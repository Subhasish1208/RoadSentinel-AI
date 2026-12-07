import logging
import tempfile
from datetime import timedelta
from pathlib import Path

from django.contrib.auth import get_user_model
from django.core.files.base import ContentFile
from django.core.management.base import BaseCommand
from django.db import transaction
from django.utils import timezone

from accounts.models import UserRole
from processing.models import JobStage, JobStatus, ModelRun, ProcessingJob
from reports.models import Report, ReportStatus, ReportType
from reports.views import _build_pdf_report
from risks.models import (
    Interaction,
    Recommendation,
    RecommendationCategory,
    RecommendationConfidence,
    RecommendationPriority,
    RecommendationSource,
    RiskEvent,
    RiskLevel,
    RiskZoneSummary,
    VideoRiskSummary,
)
from videos.models import Video, VideoStatus

logger = logging.getLogger(__name__)
User = get_user_model()


def _generate_demo_h264_bytes() -> bytes | None:
    """
    Generate a compact 6-second synthetic corridor H.264 clip so the live demo
    workspace renders real annotated video playback without external assets.
    """
    try:
        import cv2
        import numpy as np
        from processing.services.video_transcoder import transcode_to_h264
    except Exception as exc:
        logger.warning(f"Skipping synthetic demo video generation: {exc}")
        return None

    try:
        with tempfile.TemporaryDirectory() as tmp_dir:
            tmp = Path(tmp_dir)
            raw_mp4 = tmp / "demo_raw.mp4"
            h264_mp4 = tmp / "demo_h264.mp4"

            width, height, fps, total_frames = 640, 360, 15.0, 90
            fourcc = cv2.VideoWriter_fourcc(*"mp4v")
            writer = cv2.VideoWriter(str(raw_mp4), fourcc, fps, (width, height))
            if not writer.isOpened():
                return None

            for idx in range(total_frames):
                frame = np.full((height, width, 3), (38, 46, 42), dtype=np.uint8)
                # Asphalt corridor bands
                cv2.rectangle(frame, (0, 80), (width, 280), (54, 62, 58), -1)
                cv2.line(frame, (0, 180), (width, 180), (195, 205, 195), 2)
                for dash_x in range(20, width, 60):
                    cv2.line(frame, (dash_x, 130), (dash_x + 28, 130), (160, 170, 165), 1)
                    cv2.line(frame, (dash_x, 230), (dash_x + 28, 230), (160, 170, 165), 1)

                # Vehicle #101 (steady cruiser) and Vehicle #102 (closing fast near frame 18-35)
                v1_x = 120 + idx * 4
                v2_x = 30 + idx * 6
                is_critical = 15 <= idx <= 38
                box_color = (56, 64, 201) if is_critical else (80, 115, 30)

                cv2.rectangle(frame, (v1_x, 108), (v1_x + 54, 146), (80, 115, 30), 2)
                cv2.putText(frame, "V#101", (v1_x, 102), cv2.FONT_HERSHEY_SIMPLEX, 0.42, (240, 244, 240), 1)

                cv2.rectangle(frame, (v2_x, 112), (v2_x + 54, 150), box_color, 2)
                cv2.putText(frame, "V#102", (v2_x, 166), cv2.FONT_HERSHEY_SIMPLEX, 0.42, (240, 244, 240), 1)

                # Vehicle #104 (opposing lane)
                v4_x = max(20, width - 90 - idx * 5)
                cv2.rectangle(frame, (v4_x, 206), (v4_x + 56, 244), (20, 115, 184), 2)
                cv2.putText(frame, "V#104", (v4_x, 200), cv2.FONT_HERSHEY_SIMPLEX, 0.42, (240, 244, 240), 1)

                hud_text = (
                    f"ROADSENTINEL DEMO | t={idx / fps:.1f}s | HIGH TTC 1.18s"
                    if is_critical
                    else f"ROADSENTINEL DEMO | t={idx / fps:.1f}s | NOMINAL FLOW"
                )
                cv2.putText(frame, hud_text, (16, 32), cv2.FONT_HERSHEY_SIMPLEX, 0.52, (232, 240, 235), 1)
                writer.write(frame)

            writer.release()
            transcode_to_h264(raw_mp4, h264_mp4)
            if h264_mp4.exists() and h264_mp4.stat().st_size > 0:
                return h264_mp4.read_bytes()
    except Exception as exc:
        logger.warning(f"Failed generating synthetic demo video: {exc}")
    return None


class Command(BaseCommand):
    help = (
        "Idempotently seed the 3 demo users (operator, admin, authority) and, "
        "when no videos exist, a sample pre-analyzed traffic risk dataset."
    )

    def handle(self, *args, **options):
        users_data = [
            {
                "username": "operator",
                "email": "operator@roadsentinel.ai",
                "password": "operator123",
                "role": UserRole.TRAFFIC_OPERATOR,
                "first_name": "Traffic",
                "last_name": "Operator",
                "organization": "City Traffic Control",
            },
            {
                "username": "admin",
                "email": "admin@roadsentinel.ai",
                "password": "admin123",
                "role": UserRole.ADMINISTRATOR,
                "first_name": "System",
                "last_name": "Admin",
                "is_staff": True,
                "is_superuser": True,
                "organization": "RoadSentinel Admin HQ",
            },
            {
                "username": "authority",
                "email": "authority@roadsentinel.ai",
                "password": "authority123",
                "role": UserRole.GOVERNMENT_AUTHORITY,
                "first_name": "Department",
                "last_name": "Authority",
                "organization": "Department of Transportation",
            },
        ]

        seeded_users = {}
        for u_info in users_data:
            user, created = User.objects.get_or_create(
                username=u_info["username"],
                defaults={
                    "email": u_info["email"],
                    "role": u_info["role"],
                    "first_name": u_info["first_name"],
                    "last_name": u_info["last_name"],
                    "organization": u_info["organization"],
                    "is_staff": u_info.get("is_staff", False),
                    "is_superuser": u_info.get("is_superuser", False),
                },
            )
            user.email = u_info["email"]
            user.role = u_info["role"]
            user.first_name = u_info["first_name"]
            user.last_name = u_info["last_name"]
            user.organization = u_info["organization"]
            user.is_staff = u_info.get("is_staff", False)
            user.is_superuser = u_info.get("is_superuser", False)
            user.set_password(u_info["password"])
            user.save()
            seeded_users[u_info["username"]] = user
            action_label = "Created" if created else "Verified/Updated"
            self.stdout.write(self.style.SUCCESS(f"{action_label} user: {user.username} ({user.role})"))

        if Video.objects.exists():
            self.stdout.write("Database already contains video records; skipping sample telemetry seed.")
            return

        operator_user = seeded_users["operator"]
        now = timezone.now()

        with transaction.atomic():
            video = Video.objects.create(
                user=operator_user,
                filename="demo_corridor_telemetry.mp4",
                duration=12.0,
                fps=30.0,
                resolution="1280x720",
                total_frames=360,
                status=VideoStatus.COMPLETED,
            )

            demo_bytes = _generate_demo_h264_bytes()
            if demo_bytes:
                video.file.save("demo_corridor_telemetry.mp4", ContentFile(demo_bytes), save=False)
                video.processed_video.save("demo_corridor_processed.mp4", ContentFile(demo_bytes), save=False)
                video.save()

            job = ProcessingJob.objects.create(
                video=video,
                status=JobStatus.COMPLETED,
                progress=100.0,
                current_stage=JobStage.COMPLETED,
                stage_progress=100.0,
                overall_progress=100.0,
                current_frame=360,
                total_frames=360,
                video_position_seconds=12.0,
                video_duration_seconds=12.0,
                elapsed_seconds=8.4,
                processing_fps=42.8,
                eta_seconds=0.0,
                processed_detections=1420,
                processed_tracks=28,
                processed_trajectories=28,
                processed_interactions=96,
                started_at=now - timedelta(seconds=10),
                completed_at=now,
                last_progress_update=now,
            )
            ModelRun.objects.create(
                job=job,
                detector_model="YOLO26",
                detector_checkpoint="yolo26s.pt",
                risk_model="XGBoost",
                risk_model_version="1.0.0",
                pipeline_version="2.0.0",
            )

            interactions = [
                Interaction(video=video, frame_id=36, vehicle_1=101, vehicle_2=102, distance=72.0, relative_speed=155.0, closing_speed=164.5, heading_difference=6.2, approaching=True, ttc=1.18, minimum_distance=68.4),
                Interaction(video=video, frame_id=108, vehicle_1=103, vehicle_2=104, distance=94.0, relative_speed=128.0, closing_speed=132.0, heading_difference=11.4, approaching=True, ttc=1.62, minimum_distance=84.2),
                Interaction(video=video, frame_id=165, vehicle_1=105, vehicle_2=106, distance=138.0, relative_speed=74.0, closing_speed=78.5, heading_difference=9.0, approaching=True, ttc=2.45, minimum_distance=129.0),
                Interaction(video=video, frame_id=222, vehicle_1=102, vehicle_2=107, distance=162.0, relative_speed=64.0, closing_speed=68.0, heading_difference=14.1, approaching=True, ttc=2.88, minimum_distance=151.5),
                Interaction(video=video, frame_id=276, vehicle_1=108, vehicle_2=109, distance=248.0, relative_speed=22.0, closing_speed=18.5, heading_difference=3.4, approaching=True, ttc=5.40, minimum_distance=240.0),
                Interaction(video=video, frame_id=324, vehicle_1=110, vehicle_2=111, distance=310.0, relative_speed=14.0, closing_speed=11.0, heading_difference=2.1, approaching=False, ttc=6.20, minimum_distance=298.0),
            ]
            Interaction.objects.bulk_create(interactions)

            created_events = [
                RiskEvent.objects.create(
                    video=video,
                    event_id=1,
                    start_time=1.2,
                    end_time=2.6,
                    vehicles=[101, 102],
                    vehicle_classes=["car", "car"],
                    risk_level=RiskLevel.HIGH,
                    risk_score=0.912,
                    ttc=1.18,
                    minimum_distance=68.4,
                    closing_speed=164.5,
                    risk_reasons=["Critical TTC < 1.5s", "Rapid rear-end closing velocity"],
                    ml_prediction="HIGH",
                    ml_confidence=0.88,
                    final_risk="HIGH",
                    decision_source="RULE_HIGH_OVERRIDE",
                ),
                RiskEvent.objects.create(
                    video=video,
                    event_id=2,
                    start_time=3.6,
                    end_time=4.8,
                    vehicles=[103, 104],
                    vehicle_classes=["car", "truck"],
                    risk_level=RiskLevel.HIGH,
                    risk_score=0.845,
                    ttc=1.62,
                    minimum_distance=84.2,
                    closing_speed=132.0,
                    risk_reasons=["Short TTC < 2.0s", "Tight lane-merge clearance"],
                    ml_prediction="MEDIUM",
                    ml_confidence=0.74,
                    final_risk="HIGH",
                    decision_source="RULE_HIGH_OVERRIDE",
                ),
                RiskEvent.objects.create(
                    video=video,
                    event_id=3,
                    start_time=5.5,
                    end_time=6.4,
                    vehicles=[105, 106],
                    vehicle_classes=["car", "car"],
                    risk_level=RiskLevel.MEDIUM,
                    risk_score=0.584,
                    ttc=2.45,
                    minimum_distance=129.0,
                    closing_speed=78.5,
                    risk_reasons=["Moderate proximity buffer (2.0s-3.0s TTC)"],
                    ml_prediction="MEDIUM",
                    ml_confidence=0.79,
                    final_risk="MEDIUM",
                    decision_source="ML_ACCEPTED",
                ),
                RiskEvent.objects.create(
                    video=video,
                    event_id=4,
                    start_time=7.4,
                    end_time=8.3,
                    vehicles=[102, 107],
                    vehicle_classes=["car", "suv"],
                    risk_level=RiskLevel.MEDIUM,
                    risk_score=0.512,
                    ttc=2.88,
                    minimum_distance=151.5,
                    closing_speed=68.0,
                    risk_reasons=["Elevated lateral merge speed"],
                    ml_prediction="MEDIUM",
                    ml_confidence=0.71,
                    final_risk="MEDIUM",
                    decision_source="ML_ACCEPTED",
                ),
                RiskEvent.objects.create(
                    video=video,
                    event_id=5,
                    start_time=9.2,
                    end_time=9.9,
                    vehicles=[108, 109],
                    vehicle_classes=["car", "car"],
                    risk_level=RiskLevel.LOW,
                    risk_score=0.195,
                    ttc=5.40,
                    minimum_distance=240.0,
                    closing_speed=18.5,
                    risk_reasons=["Nominal headway margin"],
                    ml_prediction="LOW",
                    ml_confidence=0.93,
                    final_risk="LOW",
                    decision_source="ML_ACCEPTED",
                ),
                RiskEvent.objects.create(
                    video=video,
                    event_id=6,
                    start_time=10.8,
                    end_time=11.6,
                    vehicles=[110, 111],
                    vehicle_classes=["car", "van"],
                    risk_level=RiskLevel.LOW,
                    risk_score=0.142,
                    ttc=6.20,
                    minimum_distance=298.0,
                    closing_speed=11.0,
                    risk_reasons=["Stable flow separation"],
                    ml_prediction="LOW",
                    ml_confidence=0.95,
                    final_risk="LOW",
                    decision_source="ML_ACCEPTED",
                ),
            ]

            peak_event = created_events[0]
            medium_event = created_events[2]

            risk_summary = VideoRiskSummary.objects.create(
                video=video,
                overall_risk_score=44.5,
                overall_risk_level=RiskLevel.MEDIUM,
                zone_a_score=24.0,
                zone_b_score=72.0,
                zone_c_score=48.0,
                zone_d_score=34.0,
                total_events=6,
                low_events=2,
                medium_events=2,
                high_events=2,
                average_event_risk=0.532,
                maximum_event_risk=0.912,
                minimum_ttc=1.18,
                minimum_distance=68.4,
                maximum_closing_speed=164.5,
                highest_risk_event=peak_event,
                highest_risk_zone="Zone B",
                dominant_risk_patterns=[
                    "Short time-to-collision conflicts (TTC <= 1.5s)",
                    "Rapid rear-end closing velocities during corridor merges",
                ],
                recommendation_count=2,
            )

            zones = [
                ("Zone A", 24.0, "LOW", 1, 0, 0, 1, 0.195, 0.195, 5.40, 240.0, 18.5, 0.0, 0.0, 0.5, 0.5),
                ("Zone B", 72.0, "HIGH", 2, 2, 0, 0, 0.879, 0.912, 1.18, 68.4, 164.5, 0.5, 0.0, 1.0, 0.5),
                ("Zone C", 48.0, "MEDIUM", 2, 0, 2, 0, 0.548, 0.584, 2.45, 129.0, 78.5, 0.0, 0.5, 0.5, 1.0),
                ("Zone D", 34.0, "MEDIUM", 1, 0, 0, 1, 0.142, 0.142, 6.20, 298.0, 11.0, 0.5, 0.5, 1.0, 1.0),
            ]
            for z_id, z_score, z_lvl, tot, h, m, l, avg_r, max_r, min_t, min_d, max_s, xmin, ymin, xmax, ymax in zones:
                RiskZoneSummary.objects.create(
                    video=video,
                    zone_id=z_id,
                    zone_risk_score=z_score,
                    zone_risk_level=z_lvl,
                    total_events=tot,
                    high_events=h,
                    medium_events=m,
                    low_events=l,
                    average_event_risk=avg_r,
                    maximum_event_risk=max_r,
                    minimum_ttc=min_t,
                    minimum_distance=min_d,
                    maximum_closing_speed=max_s,
                    x_min=xmin,
                    y_min=ymin,
                    x_max=xmax,
                    y_max=ymax,
                )

            recs = [
                Recommendation.objects.create(
                    video=video,
                    risk_event=peak_event,
                    zone_id="Zone B",
                    category=RecommendationCategory.SPEED_MANAGEMENT,
                    priority=RecommendationPriority.HIGH,
                    confidence=RecommendationConfidence.HIGH,
                    title="Reduce Merge-Corridor Approach Speeds via Dynamic Advisory Signage",
                    summary=(
                        "Telemetry detected 2 HIGH-risk closing conflicts with lowest TTC 1.18s "
                        "and closing velocity up to 164.5 px/s in the upper-right corridor merge."
                    ),
                    evidence=[
                        "Event #1 (1.2s-2.6s): V#101 <-> V#102 reached TTC 1.18s at 68.4 px clearance",
                        "Maximum closing speed 164.5 px/s (2 HIGH conflicts recorded)",
                    ],
                    recommended_action=(
                        "Install radar-triggered speed advisory signage 150m upstream of the merge taper "
                        "and refresh high-contrast chevron lane guidance markings."
                    ),
                    limitations="Pixel-space velocities are uncalibrated to real-world km/h until homography calibration is applied.",
                    source=RecommendationSource.TELEMETRY_ENGINE,
                ),
                Recommendation.objects.create(
                    video=video,
                    risk_event=medium_event,
                    zone_id="Zone C",
                    category=RecommendationCategory.LANE_MANAGEMENT,
                    priority=RecommendationPriority.MEDIUM,
                    confidence=RecommendationConfidence.HIGH,
                    title="Extend Merge Taper Visibility & Solid-Line Channelization",
                    summary=(
                        "Two medium-severity lateral proximity events (TTC 2.45s-2.88s) indicate "
                        "late lane-change weaving ahead of the bottleneck."
                    ),
                    evidence=[
                        "Event #3 (5.5s-6.4s): TTC 2.45s with closing speed 78.5 px/s",
                        "Event #4 (7.4s-8.3s): Tight lateral buffer (151.5 px) during lane shift",
                    ],
                    recommended_action=(
                        "Extend solid white channelization striping 60m prior to the merge conflict zone "
                        "and add overhead lane-assignment arrows."
                    ),
                    limitations="Single camera angle may occlude downstream queue spillback beyond frame bounds.",
                    source=RecommendationSource.RULE_BASED,
                ),
            ]

            pdf_bytes = _build_pdf_report(
                video=video,
                events=RiskEvent.objects.filter(video=video),
                recs=Recommendation.objects.filter(video=video),
                risk_summary=risk_summary,
                overall_score=round(risk_summary.overall_risk_score),
                overall_level=risk_summary.overall_risk_level,
                high_cnt=2,
                med_cnt=2,
                low_cnt=2,
            )
            demo_report = Report.objects.create(
                video=video,
                report_type=ReportType.PDF,
                status=ReportStatus.COMPLETED,
                summary={
                    "video_id": video.id,
                    "filename": video.filename,
                    "duration": video.duration,
                    "overall_risk_score": round(risk_summary.overall_risk_score),
                    "overall_risk_level": risk_summary.overall_risk_level,
                    "total_risk_events": len(created_events),
                    "risk_counts": {"HIGH": 2, "MEDIUM": 2, "LOW": 2},
                    "recommendation_count": len(recs),
                },
            )
            demo_report.file.save(f"report_video_{video.id}_{demo_report.id}.pdf", ContentFile(pdf_bytes))

        self.stdout.write(
            self.style.SUCCESS(
                f"Seeded demo video #{video.id} ({video.filename}), {len(created_events)} risk events, "
                f"{len(recs)} recommendations, and PDF report #{demo_report.id}."
            )
        )
