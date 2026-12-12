import os
import sys
import time
from datetime import timedelta
from pathlib import Path

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError
from django.db import close_old_connections, transaction
from django.utils import timezone

from detections.models import Detection
from processing.models import JobStage, JobStatus, ModelRun, ProcessingJob
from processing.services.pipeline_service import ingest_pipeline_outputs
from processing.services.video_transcoder import transcode_to_h264
from risks.models import Interaction, RiskEvent, VideoRiskSummary
from tracking.models import Track
from trajectories.models import Trajectory
from videos.models import Video, VideoStatus

User = get_user_model()


class Command(BaseCommand):
    help = (
        "Run the real local RoadSentinel ML pipeline on normalized demo clips in "
        "ml/data/demo_clips/, save playable H.264 outputs to frontend/public/demo-videos/, "
        "and seed Video + telemetry records owned by the operator user."
    )

    def add_arguments(self, parser):
        project_root = Path(settings.PROJECT_ROOT)
        parser.add_argument(
            "--clips-dir",
            type=str,
            default=str(project_root / "ml" / "data" / "demo_clips"),
            help="Directory containing normalized .mp4 clips.",
        )
        parser.add_argument(
            "--output-dir",
            type=str,
            default=str(project_root / "frontend" / "public" / "demo-videos"),
            help="Directory where playable processed H.264 .mp4 files are written.",
        )
        parser.add_argument(
            "--username",
            type=str,
            default="operator",
            help="Username of the owner user for created Video records.",
        )
        parser.add_argument(
            "--crf",
            type=int,
            default=26,
            help="FFmpeg libx264 CRF compression value for output demo videos.",
        )
        parser.add_argument(
            "--max-width",
            type=int,
            default=1280,
            help="Maximum output video width (height scaled automatically).",
        )
        parser.add_argument(
            "--force",
            action="store_true",
            help="Re-run pipeline and replace existing records for matching filenames.",
        )

    def _ensure_ml_paths(self):
        project_root = Path(settings.PROJECT_ROOT)
        for p in (
            project_root,
            project_root / "ml",
            project_root / "ml" / "src",
            project_root / "ml" / "src" / "pipeline",
            project_root / "ml" / "src" / "risk",
        ):
            p_str = str(p)
            if p_str not in sys.path:
                sys.path.insert(0, p_str)

    def _get_or_seed_operator(self, username):
        user = User.objects.filter(username=username).first()
        if user is not None:
            return user
        if username == "operator":
            call_command("seed_users")
            user = User.objects.filter(username=username).first()
        if user is None:
            raise CommandError(f"Owner user '{username}' does not exist.")
        return user

    def handle(self, *args, **options):
        clips_dir = Path(options["clips_dir"]).resolve()
        output_dir = Path(options["output_dir"]).resolve()
        username = options["username"]
        crf = options["crf"]
        max_width = options["max_width"]
        force = options["force"]

        if not clips_dir.is_dir():
            raise CommandError(f"Clips directory not found: {clips_dir}")

        clip_paths = sorted(
            p for p in clips_dir.glob("*.mp4") if not p.name.startswith("_tmp_")
        )
        if not clip_paths:
            raise CommandError(f"No .mp4 clips found in: {clips_dir}")

        output_dir.mkdir(parents=True, exist_ok=True)
        ultralytics_dir = Path(settings.PROJECT_ROOT) / "ml" / "outputs" / ".ultralytics"
        ultralytics_dir.mkdir(parents=True, exist_ok=True)
        os.environ.setdefault("YOLO_CONFIG_DIR", str(ultralytics_dir))
        self._ensure_ml_paths()

        import config as cfg
        from run_hybrid import run_hybrid_pipeline
        from run_roadsentinel import RoadSentinelPipeline

        yolo_settings_path = Path(getattr(settings, "YOLO26_MODEL_PATH", ""))
        if not Path(cfg.YOLO_MODEL_NAME).exists() and yolo_settings_path.exists():
            cfg.YOLO_MODEL_NAME = str(yolo_settings_path)

        operator_user = self._get_or_seed_operator(username)
        self.stdout.write(
            f"Ingesting {len(clip_paths)} clip(s) from {clips_dir} -> {output_dir} "
            f"(owner={operator_user.username}, db={settings.DATABASES['default']['ENGINE']})"
        )

        summary_rows = []

        for clip_path in clip_paths:
            filename = clip_path.name
            playback_url = f"/demo-videos/{filename}"
            out_mp4 = output_dir / filename

            existing = Video.objects.filter(filename=filename).first()
            if existing and not force:
                self.stdout.write(
                    f"[SKIP] {filename} already exists in database (Video #{existing.id})."
                )
                summary_rows.append(self._collect_summary_row(existing, out_mp4))
                continue

            self.stdout.write(f"\n[RUN] Processing {filename} ...")
            t0 = time.time()
            started_at = timezone.now()

            pipeline_obj = RoadSentinelPipeline(input_video_rel=str(clip_path))
            pipeline_obj.run_all()
            latest_run_dir = Path(pipeline_obj.paths["run_dir"])

            run_hybrid_pipeline(
                video_input=str(clip_path),
                run_dir=latest_run_dir,
                render_video=False,
            )

            final_video_path = latest_run_dir / "visualization" / "roadsentinel_final.mp4"
            transcode_source = final_video_path if final_video_path.exists() else clip_path
            transcode_to_h264(
                transcode_source,
                out_mp4,
                crf=crf,
                max_width=max_width,
            )

            elapsed = round(time.time() - t0, 1)
            completed_at = started_at + timedelta(seconds=elapsed)
            video_props = pipeline_obj.video_props or {}
            total_frames = int(video_props.get("total_frames") or 0)
            duration_sec = float(video_props.get("duration_sec") or 0.0)
            fps_val = float(video_props.get("fps") or 0.0)
            width = int(video_props.get("width") or 1280)
            height = int(video_props.get("height") or 720)
            proc_fps = round(total_frames / elapsed, 1) if elapsed > 0 and total_frames > 0 else 0.0

            # Refresh remote DB connection after long local CPU inference before writing.
            close_old_connections()

            with transaction.atomic():
                if existing and force:
                    existing.delete()

                video = Video(
                    user=operator_user,
                    filename=filename,
                    duration=duration_sec,
                    fps=fps_val,
                    resolution=f"{width}x{height}",
                    total_frames=total_frames,
                    status=VideoStatus.COMPLETED,
                )
                video.processed_video.name = playback_url
                video.save()

                ingest_pipeline_outputs(video, latest_run_dir)

                # Preserve the static /demo-videos/ playback path after ingest_pipeline_outputs.
                video.refresh_from_db()
                video.processed_video.name = playback_url
                video.status = VideoStatus.COMPLETED
                video.save()

                det_cnt = Detection.objects.filter(video=video).count()
                trk_cnt = Track.objects.filter(video=video).count()
                traj_cnt = Trajectory.objects.filter(video=video).count()
                inter_cnt = Interaction.objects.filter(video=video).count()

                job = ProcessingJob.objects.create(
                    video=video,
                    status=JobStatus.COMPLETED,
                    progress=100.0,
                    current_stage=JobStage.COMPLETED,
                    stage_progress=100.0,
                    overall_progress=100.0,
                    current_frame=total_frames,
                    total_frames=total_frames,
                    video_position_seconds=duration_sec,
                    video_duration_seconds=duration_sec,
                    elapsed_seconds=elapsed,
                    processing_fps=proc_fps,
                    eta_seconds=0.0,
                    processed_detections=det_cnt,
                    processed_tracks=trk_cnt,
                    processed_trajectories=traj_cnt,
                    processed_interactions=inter_cnt,
                    started_at=started_at,
                    completed_at=completed_at,
                    last_progress_update=completed_at,
                )

                ModelRun.objects.update_or_create(
                    job=job,
                    defaults={
                        "detector_model": "YOLO26",
                        "detector_checkpoint": Path(cfg.YOLO_MODEL_NAME).name,
                        "risk_model": "XGBoost",
                        "risk_model_version": "1.0.0",
                        "pipeline_version": "2.0.0",
                    },
                )

            self.stdout.write(
                self.style.SUCCESS(
                    f"[OK] Video #{video.id} ({filename}) -> {playback_url} "
                    f"({out_mp4.stat().st_size / (1024 * 1024):.2f} MB)"
                )
            )
            summary_rows.append(self._collect_summary_row(video, out_mp4))

        self._print_verification_table(summary_rows, output_dir)

    def _collect_summary_row(self, video, out_mp4):
        det_cnt = Detection.objects.filter(video=video).count()
        trk_cnt = Track.objects.filter(video=video).count()
        events_qs = RiskEvent.objects.filter(video=video)
        ev_cnt = events_qs.count()
        high_cnt = events_qs.filter(risk_level="HIGH").count()
        med_cnt = events_qs.filter(risk_level="MEDIUM").count()
        summary = VideoRiskSummary.objects.filter(video=video).first()
        risk_score = (
            f"{summary.overall_risk_score:.1f}/100 ({summary.overall_risk_level})"
            if summary
            else "N/A"
        )
        size_mb = (
            out_mp4.stat().st_size / (1024 * 1024)
            if out_mp4.exists()
            else 0.0
        )
        return {
            "video_id": video.id,
            "filename": video.filename,
            "playback_path": video.processed_video.name or "",
            "size_mb": size_mb,
            "objects": f"{det_cnt} det / {trk_cnt} trk",
            "incidents": f"{ev_cnt} (H:{high_cnt}, M:{med_cnt})",
            "risk_score": risk_score,
        }

    def _print_verification_table(self, rows, output_dir):
        total_bytes = sum(
            p.stat().st_size for p in output_dir.glob("*.mp4") if p.is_file()
        )
        total_mb = total_bytes / (1024 * 1024)

        header = (
            f"{'ID':<4} | {'Filename':<32} | {'Size (MB)':>9} | "
            f"{'Detected Objects':<18} | {'Incidents':<18} | {'Risk Score':<20} | {'Playback Path'}"
        )
        sep = "-" * len(header)
        self.stdout.write("\n" + sep)
        self.stdout.write(header)
        self.stdout.write(sep)
        for r in rows:
            self.stdout.write(
                f"{r['video_id']:<4} | {r['filename']:<32} | {r['size_mb']:>9.2f} | "
                f"{r['objects']:<18} | {r['incidents']:<18} | {r['risk_score']:<20} | {r['playback_path']}"
            )
        self.stdout.write(sep)
        self.stdout.write(
            self.style.SUCCESS(
                f"Total size of {output_dir}: {total_mb:.2f} MB across {len(list(output_dir.glob('*.mp4')))} file(s)"
            )
        )
