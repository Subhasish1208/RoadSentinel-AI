import csv
import json
import os
import tempfile
from pathlib import Path
from unittest.mock import MagicMock, patch
import cv2
import numpy as np
import pandas as pd
from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from rest_framework import status
from rest_framework.test import APIClient
from accounts.models import UserRole
from processing.models import ProcessingJob, JobStatus
from processing.services.pipeline_service import ingest_pipeline_outputs, run_pipeline_for_job
from processing.services.video_transcoder import transcode_to_h264
from risks.models import Interaction, RiskEvent, VideoRiskSummary
from videos.models import Video, VideoStatus
from risk.hybrid_risk_engine import HybridRiskEngine, normalize_ml_label
from pipeline.run_hybrid import run_hybrid_pipeline
from ml.predict_risk import RiskPredictor
from ml.train_risk_model import build_preprocessor, prepare_features, split_grouped_dataset
from sklearn.pipeline import Pipeline
from sklearn.utils.class_weight import compute_sample_weight
from xgboost import XGBClassifier
from xgboost.core import XGBoostError
import joblib

User = get_user_model()


def _create_dummy_opencv_mp4(path: Path, frames: int = 5):
    path.parent.mkdir(parents=True, exist_ok=True)
    fourcc = cv2.VideoWriter_fourcc(*"mp4v")
    writer = cv2.VideoWriter(str(path), fourcc, 10.0, (64, 64))
    for i in range(frames):
        frame = np.full((64, 64, 3), i * 40, dtype=np.uint8)
        writer.write(frame)
    writer.release()


class VideoTranscoderAndPipelineTests(TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        self.media_dir = Path(self.temp_dir.name) / "media"
        self.media_dir.mkdir(parents=True, exist_ok=True)
        self.override = override_settings(MEDIA_ROOT=str(self.media_dir))
        self.override.enable()
        self.addCleanup(self.override.disable)

    def test_transcode_to_h264_converts_opencv_mp4(self):
        src = Path(self.temp_dir.name) / "opencv_input.mp4"
        dst = Path(self.temp_dir.name) / "browser_h264.mp4"
        _create_dummy_opencv_mp4(src, frames=5)

        out = transcode_to_h264(src, dst)
        self.assertEqual(out, dst)
        self.assertTrue(dst.exists())
        self.assertGreater(dst.stat().st_size, 0)
        self.assertIn(b"avc1", dst.read_bytes())

        cap = cv2.VideoCapture(str(dst))
        self.assertTrue(cap.isOpened())
        cap.release()

    def test_transcode_to_h264_missing_input_raises(self):
        missing = Path(self.temp_dir.name) / "does_not_exist.mp4"
        with self.assertRaises(FileNotFoundError):
            transcode_to_h264(missing)

    def test_run_pipeline_transcodes_final_video_and_saves_processed_video(self):
        user = User.objects.create_user(
            username='pipeline_op',
            password='password123',
            role=UserRole.TRAFFIC_OPERATOR,
        )
        raw_src = Path(self.temp_dir.name) / "raw_upload.mp4"
        _create_dummy_opencv_mp4(raw_src, frames=4)

        with open(raw_src, "rb") as f:
            video = Video.objects.create(
                user=user,
                file=SimpleUploadedFile('raw_upload.mp4', f.read(), content_type='video/mp4'),
                filename='raw_upload.mp4',
                status=VideoStatus.UPLOADED,
            )
        job = ProcessingJob.objects.create(video=video, status=JobStatus.QUEUED)

        fake_run_dir = Path(self.temp_dir.name) / "run_test"
        final_video = fake_run_dir / "visualization" / "roadsentinel_final.mp4"
        _create_dummy_opencv_mp4(final_video, frames=4)

        mock_pipeline = MagicMock()
        mock_pipeline.paths = {"run_dir": str(fake_run_dir)}
        mock_pipeline.video_props = {"total_frames": 4}
        mock_pipeline.tracking_rows = [1, 2]

        with (
            patch("processing.services.pipeline_service.RoadSentinelPipeline", return_value=mock_pipeline),
            patch("processing.services.pipeline_service.run_hybrid_pipeline") as mock_run_hybrid,
            patch("processing.services.pipeline_service.ingest_pipeline_outputs"),
        ):
            ok = run_pipeline_for_job(job.id)

        self.assertTrue(ok)
        mock_run_hybrid.assert_called_once_with(
            video_input=video.file.path,
            run_dir=fake_run_dir,
            render_video=False,
        )
        video.refresh_from_db()
        job.refresh_from_db()
        self.assertEqual(job.status, JobStatus.COMPLETED)
        self.assertEqual(video.status, VideoStatus.COMPLETED)
        self.assertTrue(bool(video.processed_video.name))
        self.assertTrue(video.processed_video.name.startswith("processed/"))
        self.assertTrue(os.path.exists(video.processed_video.path))
        self.assertIn(b"avc1", Path(video.processed_video.path).read_bytes())

    def test_ingest_pipeline_outputs_interaction_distance_fallback_and_summary_metrics(self):
        user = User.objects.create_user(
            username='ingest_op',
            password='password123',
            role=UserRole.TRAFFIC_OPERATOR,
        )
        video = Video.objects.create(
            user=user,
            filename='ingest.mp4',
            status=VideoStatus.PROCESSING,
        )

        run_dir = Path(self.temp_dir.name) / "ingest_run"
        (run_dir / "tracking").mkdir(parents=True, exist_ok=True)
        (run_dir / "trajectories").mkdir(parents=True, exist_ok=True)
        (run_dir / "features").mkdir(parents=True, exist_ok=True)
        (run_dir / "risk").mkdir(parents=True, exist_ok=True)
        (run_dir / "reports").mkdir(parents=True, exist_ok=True)

        # traffic_features.csv has 'distance' but no 'minimum_distance' column
        with open(run_dir / "features" / "traffic_features.csv", "w", newline="") as f:
            writer = csv.writer(f)
            writer.writerow([
                "frame_id", "v1_id", "v2_id", "distance",
                "relative_speed", "closing_speed", "heading_difference", "approaching", "ttc",
            ])
            writer.writerow([10, 1, 2, "125.5", "20.0", "180.0", "15.0", "True", "1.10"])
            writer.writerow([11, 1, 2, "250.0", "10.0", "50.0", "5.0", "False", ""])

        # risk_events.csv has 'distance' and 'closing_speed'
        with open(run_dir / "risk" / "risk_events.csv", "w", newline="") as f:
            writer = csv.writer(f)
            writer.writerow([
                "event_id", "start_time", "end_time", "v1_id", "v2_id",
                "risk_level", "risk_score", "ttc", "distance", "closing_speed",
            ])
            writer.writerow([1, "0.5", "1.2", 1, 2, "HIGH", "0.82", "1.10", "125.5", "180.0"])

        ingest_pipeline_outputs(video, run_dir)

        interactions = list(Interaction.objects.filter(video=video).order_by('frame_id'))
        self.assertEqual(len(interactions), 2)
        self.assertAlmostEqual(interactions[0].minimum_distance, 125.5)
        self.assertAlmostEqual(interactions[1].minimum_distance, 250.0)

        summary = VideoRiskSummary.objects.get(video=video)
        self.assertEqual(summary.total_events, 1)
        self.assertEqual(summary.high_events, 1)
        self.assertAlmostEqual(summary.minimum_ttc, 1.10)
        self.assertAlmostEqual(summary.minimum_distance, 125.5)
        self.assertAlmostEqual(summary.maximum_closing_speed, 180.0)


class HybridRiskPipelineIntegrationTests(TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)

    def _sample_feature_df(self):
        return pd.DataFrame([
            {
                "timestamp": 0.5, "frame_id": 10, "v1_id": 1, "v2_id": 2,
                "distance": 45.0, "ttc": 0.9, "closing_speed": 50.0,
                "relative_speed": 52.0, "v1_speed": 40.0, "v2_speed": 15.0,
                "v1_acceleration": -3.0, "v2_acceleration": 0.5,
                "heading_difference": 12.0, "trajectory_crossing": 1.0,
                "approaching": 1.0, "v1_class": "car", "v2_class": "car",
            },
            {
                "timestamp": 1.0, "frame_id": 20, "v1_id": 3, "v2_id": 4,
                "distance": 110.0, "ttc": 2.4, "closing_speed": 30.0,
                "relative_speed": 31.0, "v1_speed": 32.0, "v2_speed": 20.0,
                "v1_acceleration": -0.5, "v2_acceleration": 0.0,
                "heading_difference": 18.0, "trajectory_crossing": 0.0,
                "approaching": 1.0, "v1_class": "car", "v2_class": "truck",
            },
            {
                "timestamp": 1.5, "frame_id": 30, "v1_id": 5, "v2_id": 6,
                "distance": 160.0, "ttc": 4.2, "closing_speed": 18.0,
                "relative_speed": 20.0, "v1_speed": 25.0, "v2_speed": 22.0,
                "v1_acceleration": 0.1, "v2_acceleration": 0.2,
                "heading_difference": 4.0, "trajectory_crossing": 0.0,
                "approaching": 1.0, "v1_class": "car", "v2_class": "car",
            },
            {
                "timestamp": 2.0, "frame_id": 40, "v1_id": 7, "v2_id": 8,
                "distance": 300.0, "ttc": "", "closing_speed": 2.0,
                "relative_speed": 5.0, "v1_speed": 20.0, "v2_speed": 20.0,
                "v1_acceleration": 0.0, "v2_acceleration": 0.0,
                "heading_difference": 1.0, "trajectory_crossing": 0.0,
                "approaching": 0.0, "v1_class": "car", "v2_class": "car",
            },
        ])

    def _sample_rule_rows(self):
        return [
            {
                "timestamp": "0.5", "frame_id": "10", "v1_id": "1", "v1_class": "car",
                "v2_id": "2", "v2_class": "car", "distance": "45.0", "relative_speed": "52.0",
                "closing_speed": "50.0", "ttc": "0.9", "trajectory_crossing": "True",
                "approaching": "True", "heading_difference": "12.0",
                "risk_score": "0.85", "risk_level": "HIGH",
                "ttc_score": "0.8", "distance_score": "0.7", "closing_speed_score": "0.6",
                "trajectory_score": "0.5", "heading_score": "0.2",
                "risk_reasons": "Critical TTC < 1.0s",
            },
            {
                "timestamp": "1.0", "frame_id": "20", "v1_id": "3", "v1_class": "car",
                "v2_id": "4", "v2_class": "truck", "distance": "110.0", "relative_speed": "31.0",
                "closing_speed": "30.0", "ttc": "2.4", "trajectory_crossing": "False",
                "approaching": "True", "heading_difference": "18.0",
                "risk_score": "0.22", "risk_level": "LOW",
                "ttc_score": "0.2", "distance_score": "0.2", "closing_speed_score": "0.2",
                "trajectory_score": "0.0", "heading_score": "0.1",
                "risk_reasons": "Normal spacing",
            },
            {
                "timestamp": "1.5", "frame_id": "30", "v1_id": "5", "v1_class": "car",
                "v2_id": "6", "v2_class": "car", "distance": "160.0", "relative_speed": "20.0",
                "closing_speed": "18.0", "ttc": "4.2", "trajectory_crossing": "False",
                "approaching": "True", "heading_difference": "4.0",
                "risk_score": "0.45", "risk_level": "MEDIUM",
                "ttc_score": "0.3", "distance_score": "0.4", "closing_speed_score": "0.3",
                "trajectory_score": "0.0", "heading_score": "0.1",
                "risk_reasons": "Moderate closing speed",
            },
            {
                "timestamp": "2.0", "frame_id": "40", "v1_id": "7", "v1_class": "car",
                "v2_id": "8", "v2_class": "car", "distance": "300.0", "relative_speed": "5.0",
                "closing_speed": "2.0", "ttc": "", "trajectory_crossing": "False",
                "approaching": "False", "heading_difference": "1.0",
                "risk_score": "0.35", "risk_level": "MEDIUM",
                "ttc_score": "0.0", "distance_score": "0.3", "closing_speed_score": "0.1",
                "trajectory_score": "0.0", "heading_score": "0.0",
                "risk_reasons": "Lane change proximity",
            },
        ]

    def test_xgboost_model_path_points_to_models_dir(self):
        expected = Path(settings.PROJECT_ROOT) / "ml" / "models" / "risk_model.pkl"
        self.assertEqual(Path(settings.XGBOOST_MODEL_PATH), expected)
        self.assertTrue(expected.exists())

    def test_normalize_ml_label(self):
        self.assertEqual(normalize_ml_label("SAFE"), "LOW")
        self.assertEqual(normalize_ml_label("MEDIUM_RISK"), "MEDIUM")
        self.assertEqual(normalize_ml_label("HIGH_RISK"), "HIGH")
        self.assertEqual(normalize_ml_label("low"), "LOW")
        self.assertEqual(normalize_ml_label("MEDIUM"), "MEDIUM")
        self.assertEqual(normalize_ml_label("HIGH"), "HIGH")

    def test_vectorized_process_feature_dataframe_and_hybrid_csv_export(self):
        out_dir = Path(self.temp_dir.name) / "hybrid_out"
        mock_predictor = MagicMock()
        mock_predictor.predict_batch.return_value = [
            {"prediction": "SAFE", "confidence": 0.91, "probabilities": {"SAFE": 0.91, "MEDIUM_RISK": 0.08, "HIGH_RISK": 0.01}},
            {"prediction": "MEDIUM_RISK", "confidence": 0.86, "probabilities": {"SAFE": 0.10, "MEDIUM_RISK": 0.86, "HIGH_RISK": 0.04}},
            {"prediction": "SAFE", "confidence": 0.55, "probabilities": {"SAFE": 0.55, "MEDIUM_RISK": 0.40, "HIGH_RISK": 0.05}},
            {"prediction": "SAFE", "confidence": 0.93, "probabilities": {"SAFE": 0.93, "MEDIUM_RISK": 0.06, "HIGH_RISK": 0.01}},
        ]

        with patch("risk.hybrid_risk_engine.RiskPredictor", return_value=mock_predictor):
            engine = HybridRiskEngine(confidence_threshold=0.70, output_dir=out_dir)

        df_feats = self._sample_feature_df()
        rule_rows = self._sample_rule_rows()
        results, disagreements = engine.process_feature_dataframe(df_feats, rule_rows)

        # Must run a single vectorized predict_batch() call and zero predict_single() calls
        mock_predictor.predict_batch.assert_called_once()
        mock_predictor.predict_single.assert_not_called()

        self.assertEqual(len(results), 4)
        self.assertEqual(results[0]["decision_source"], "RULE_HIGH_OVERRIDE")
        self.assertEqual(results[0]["final_risk"], "HIGH")
        self.assertEqual(results[1]["decision_source"], "ML")
        self.assertEqual(results[1]["final_risk"], "MEDIUM")
        self.assertEqual(results[2]["decision_source"], "RULE_FALLBACK")
        self.assertEqual(results[2]["final_risk"], "MEDIUM")
        self.assertEqual(results[3]["decision_source"], "ML")
        self.assertEqual(results[3]["final_risk"], "LOW")

        # Verify per-run CSV exports exist inside out_dir
        hybrid_csv = out_dir / "hybrid_risk_events.csv"
        disagree_csv = out_dir / "hybrid_disagreements.csv"
        self.assertTrue(hybrid_csv.exists())
        self.assertTrue(disagree_csv.exists())
        self.assertEqual(len(disagreements), 4)

        with open(hybrid_csv, newline="") as fh:
            exported = list(csv.DictReader(fh))

        self.assertEqual(len(exported), 4)
        required_cols = {
            "event_id", "timestamp", "start_time", "end_time", "frame_id",
            "v1_id", "v2_id", "distance", "minimum_distance", "closing_speed",
            "ttc", "risk_score", "risk_level", "risk_reasons",
            "ml_prediction", "ml_confidence", "final_risk", "decision_source",
        }
        self.assertTrue(required_cols.issubset(set(exported[0].keys())))
        self.assertEqual(exported[1]["ml_prediction"], "MEDIUM_RISK")
        self.assertEqual(exported[1]["final_risk"], "MEDIUM")
        self.assertEqual(exported[1]["decision_source"], "ML")
        self.assertEqual(exported[3]["ml_prediction"], "SAFE")
        self.assertEqual(exported[3]["final_risk"], "LOW")

    def test_run_hybrid_pipeline_with_explicit_run_dir_and_no_render(self):
        run_dir = Path(self.temp_dir.name) / "run_explicit"
        (run_dir / "risk").mkdir(parents=True, exist_ok=True)
        (run_dir / "features").mkdir(parents=True, exist_ok=True)

        self._sample_feature_df().to_csv(run_dir / "features" / "traffic_features.csv", index=False)
        rule_rows = self._sample_rule_rows()
        with open(run_dir / "risk" / "risk_events.csv", "w", newline="") as fh:
            writer = csv.DictWriter(fh, fieldnames=list(rule_rows[0].keys()))
            writer.writeheader()
            writer.writerows(rule_rows)

        mock_predictor = MagicMock()
        mock_predictor.predict_batch.return_value = [
            {"prediction": "SAFE", "confidence": 0.91, "probabilities": {"SAFE": 0.91, "MEDIUM_RISK": 0.08, "HIGH_RISK": 0.01}},
            {"prediction": "MEDIUM_RISK", "confidence": 0.86, "probabilities": {"SAFE": 0.10, "MEDIUM_RISK": 0.86, "HIGH_RISK": 0.04}},
            {"prediction": "SAFE", "confidence": 0.55, "probabilities": {"SAFE": 0.55, "MEDIUM_RISK": 0.40, "HIGH_RISK": 0.05}},
            {"prediction": "SAFE", "confidence": 0.93, "probabilities": {"SAFE": 0.93, "MEDIUM_RISK": 0.06, "HIGH_RISK": 0.01}},
        ]

        with patch("risk.hybrid_risk_engine.RiskPredictor", return_value=mock_predictor):
            report = run_hybrid_pipeline(
                video_input="nonexistent_video.mp4",
                threshold=0.70,
                run_dir=run_dir,
                render_video=False,
            )

        hybrid_dir = run_dir / "hybrid"
        self.assertTrue((hybrid_dir / "hybrid_risk_events.csv").exists())
        self.assertTrue((hybrid_dir / "hybrid_disagreements.csv").exists())
        self.assertTrue((hybrid_dir / "hybrid_report.json").exists())
        self.assertTrue((hybrid_dir / "model_card.md").exists())
        self.assertFalse((hybrid_dir / "hybrid_risk_video.mp4").exists())
        self.assertEqual(report["total_interactions"], 4)

        config_path = Path(settings.PROJECT_ROOT) / "ml" / "models" / "model_config.json"
        with open(config_path) as fh:
            model_cfg = json.load(fh)
        expected_acc = f"{model_cfg['test_metrics']['accuracy'] * 100:.2f}%"
        card_text = (hybrid_dir / "model_card.md").read_text()
        self.assertIn(expected_acc, card_text)

    def test_ingest_pipeline_outputs_saves_hybrid_ml_override_and_fallback_rows(self):
        user = User.objects.create_user(
            username='hybrid_ingest_op',
            password='password123',
            role=UserRole.TRAFFIC_OPERATOR,
        )
        video = Video.objects.create(
            user=user,
            filename='hybrid_ingest.mp4',
            status=VideoStatus.PROCESSING,
        )

        run_dir = Path(self.temp_dir.name) / "run_hybrid_ingest"
        (run_dir / "risk").mkdir(parents=True, exist_ok=True)
        (run_dir / "features").mkdir(parents=True, exist_ok=True)
        (run_dir / "reports").mkdir(parents=True, exist_ok=True)

        df_feats = self._sample_feature_df().iloc[:3].copy()
        rule_rows = self._sample_rule_rows()[:3]

        mock_predictor = MagicMock()
        mock_predictor.predict_batch.return_value = [
            {"prediction": "SAFE", "confidence": 0.90, "probabilities": {"SAFE": 0.90, "MEDIUM_RISK": 0.08, "HIGH_RISK": 0.02}},
            {"prediction": "MEDIUM_RISK", "confidence": 0.85, "probabilities": {"SAFE": 0.10, "MEDIUM_RISK": 0.85, "HIGH_RISK": 0.05}},
            {"prediction": "SAFE", "confidence": 0.55, "probabilities": {"SAFE": 0.55, "MEDIUM_RISK": 0.40, "HIGH_RISK": 0.05}},
        ]

        with patch("risk.hybrid_risk_engine.RiskPredictor", return_value=mock_predictor):
            engine = HybridRiskEngine(confidence_threshold=0.70, output_dir=run_dir / "hybrid")
            engine.process_feature_dataframe(df_feats, rule_rows)

        # Write a different risk_events.csv to prove hybrid_risk_events.csv is preferred
        with open(run_dir / "risk" / "risk_events.csv", "w", newline="") as fh:
            writer = csv.DictWriter(fh, fieldnames=list(rule_rows[0].keys()))
            writer.writeheader()
            writer.writerows(rule_rows)

        ingest_pipeline_outputs(video, run_dir)

        events = list(RiskEvent.objects.filter(video=video).order_by("event_id"))
        self.assertEqual(len(events), 3)

        # Event 1: RULE_HIGH_OVERRIDE
        self.assertEqual(events[0].risk_level, "HIGH")
        self.assertEqual(events[0].final_risk, "HIGH")
        self.assertEqual(events[0].ml_prediction, "SAFE")
        self.assertAlmostEqual(events[0].ml_confidence, 0.90)
        self.assertEqual(events[0].decision_source, "RULE_HIGH_OVERRIDE")

        # Event 2: ML promoted LOW -> MEDIUM
        self.assertEqual(events[1].risk_level, "MEDIUM")
        self.assertEqual(events[1].final_risk, "MEDIUM")
        self.assertEqual(events[1].ml_prediction, "MEDIUM_RISK")
        self.assertAlmostEqual(events[1].ml_confidence, 0.85)
        self.assertEqual(events[1].decision_source, "ML")

        # Event 3: RULE_FALLBACK kept MEDIUM
        self.assertEqual(events[2].risk_level, "MEDIUM")
        self.assertEqual(events[2].final_risk, "MEDIUM")
        self.assertEqual(events[2].ml_prediction, "SAFE")
        self.assertAlmostEqual(events[2].ml_confidence, 0.55)
        self.assertEqual(events[2].decision_source, "RULE_FALLBACK")

        summary = VideoRiskSummary.objects.get(video=video)
        self.assertEqual(summary.total_events, 3)
        self.assertEqual(summary.high_events, 1)
        self.assertEqual(summary.medium_events, 2)
        self.assertEqual(summary.low_events, 0)

    def test_split_grouped_dataset_zero_overlap_and_canonical_pairs(self):
        rows = []
        pairs = [
            (1, 2, "SAFE"), (2, 1, "SAFE"),
            (3, 4, "SAFE"), (5, 6, "SAFE"), (7, 8, "SAFE"),
            (9, 10, "MEDIUM_RISK"), (10, 9, "MEDIUM_RISK"),
            (11, 12, "MEDIUM_RISK"), (13, 14, "MEDIUM_RISK"),
            (15, 16, "HIGH_RISK"), (17, 18, "HIGH_RISK"), (19, 20, "HIGH_RISK"),
        ]
        fid = 1
        for v1, v2, lbl in pairs:
            for _ in range(3):
                rows.append({"frame_id": fid, "v1_id": v1, "v2_id": v2, "human_label": lbl})
                fid += 1

        df_full = pd.DataFrame(rows)
        df_train, df_val, df_test = split_grouped_dataset(df_full, seed=42)

        self.assertGreater(len(df_train), 0)
        self.assertGreater(len(df_val), 0)
        self.assertGreater(len(df_test), 0)
        self.assertEqual(len(df_train) + len(df_val) + len(df_test), len(df_full))

        train_groups = set(df_train["group_key"])
        val_groups = set(df_val["group_key"])
        test_groups = set(df_test["group_key"])
        self.assertTrue(train_groups.isdisjoint(val_groups))
        self.assertTrue(train_groups.isdisjoint(test_groups))
        self.assertTrue(val_groups.isdisjoint(test_groups))

        # Reversed pairs (1,2)/(2,1) and (9,10)/(10,9) share canonical keys "1_2" and "9_10"
        self.assertEqual(sum("1_2" in g for g in (train_groups, val_groups, test_groups)), 1)
        self.assertEqual(sum("9_10" in g for g in (train_groups, val_groups, test_groups)), 1)

    def test_portable_xgboost_json_and_preprocessor_round_trip_in_risk_predictor(self):
        # Build synthetic multi-class training data across all 3 labels
        base_rows = []
        for i in range(6):
            base_rows.append({
                "distance": 260.0 + i * 5, "ttc": "", "closing_speed": 2.0,
                "relative_speed": 4.0, "v1_speed": 20.0, "v2_speed": 20.0,
                "v1_acceleration": 0.0, "v2_acceleration": 0.0, "heading_difference": 2.0,
                "trajectory_crossing": 0.0, "approaching": 0.0,
                "v1_class": "car", "v2_class": "car", "human_label": "SAFE",
            })
            base_rows.append({
                "distance": 110.0 + i * 2, "ttc": 2.5, "closing_speed": 30.0,
                "relative_speed": 32.0, "v1_speed": 35.0, "v2_speed": 20.0,
                "v1_acceleration": -1.0, "v2_acceleration": 0.2, "heading_difference": 25.0,
                "trajectory_crossing": 0.0, "approaching": 1.0,
                "v1_class": "car", "v2_class": "truck", "human_label": "MEDIUM_RISK",
            })
            base_rows.append({
                "distance": 35.0 + i, "ttc": 0.7, "closing_speed": 55.0,
                "relative_speed": 58.0, "v1_speed": 45.0, "v2_speed": 10.0,
                "v1_acceleration": -4.0, "v2_acceleration": 0.5, "heading_difference": 45.0,
                "trajectory_crossing": 1.0, "approaching": 1.0,
                "v1_class": "car", "v2_class": "car", "human_label": "HIGH_RISK",
            })

        df_train = pd.DataFrame(base_rows)
        X_train, y_train = prepare_features(df_train)
        preprocessor, _, _, _ = build_preprocessor()
        sample_weights = compute_sample_weight("balanced", y_train)

        clf = XGBClassifier(
            n_estimators=20, max_depth=3, learning_rate=0.1,
            random_state=42, eval_metric="mlogloss",
        )
        pipe = Pipeline(steps=[("prep", preprocessor), ("clf", clf)])
        pipe.fit(X_train, y_train, clf__sample_weight=sample_weights)

        models_dir = Path(self.temp_dir.name) / "portable_models"
        models_dir.mkdir(parents=True, exist_ok=True)
        joblib.dump(pipe.named_steps["prep"], models_dir / "preprocessor.joblib")
        pipe.named_steps["clf"].save_model(str(models_dir / "xgb_risk_model.json"))
        with open(models_dir / "model_config.json", "w") as fh:
            json.dump({"model_type": "XGBoost"}, fh)

        # Intentionally omit risk_model.pkl to ensure portable format is loaded
        predictor = RiskPredictor(
            model_path=models_dir / "risk_model.pkl",
            config_path=models_dir / "model_config.json",
        )
        preds = predictor.predict_batch(self._sample_feature_df())
        self.assertEqual(len(preds), 4)
        for res in preds:
            self.assertIn(res["prediction"], {"SAFE", "MEDIUM_RISK", "HIGH_RISK"})
            self.assertGreater(res["confidence"], 0.0)
            self.assertAlmostEqual(sum(res["probabilities"].values()), 1.0, places=2)

    def test_hybrid_risk_engine_graceful_fallback_on_xgboost_error(self):
        out_dir = Path(self.temp_dir.name) / "fallback_hybrid"
        with (
            patch("risk.hybrid_risk_engine.RiskPredictor", side_effect=XGBoostError("input stream corrupted")),
            self.assertLogs("risk.hybrid_risk_engine", level="WARNING") as log_ctx,
        ):
            engine = HybridRiskEngine(confidence_threshold=0.70, output_dir=out_dir)

        self.assertIsNone(engine.predictor)
        self.assertTrue(any("XGBoostError" in msg for msg in log_ctx.output))

        # Also verify real corrupted .pkl unpickling failure degrades gracefully
        corrupt_dir = Path(self.temp_dir.name) / "corrupt_models"
        corrupt_dir.mkdir(parents=True, exist_ok=True)
        corrupt_pkl = corrupt_dir / "risk_model.pkl"
        corrupt_pkl.write_bytes(b"not a valid pickle stream")
        with self.assertLogs("risk.hybrid_risk_engine", level="WARNING"):
            corrupt_engine = HybridRiskEngine(
                confidence_threshold=0.70,
                output_dir=out_dir,
                model_path=corrupt_pkl,
                config_path=corrupt_dir / "model_config.json",
            )
        self.assertIsNone(corrupt_engine.predictor)

        df_feats = self._sample_feature_df().iloc[:3].copy()
        rule_rows = self._sample_rule_rows()[:3]  # HIGH, LOW, MEDIUM
        results, disagreements = engine.process_feature_dataframe(df_feats, rule_rows)

        self.assertEqual(len(results), 3)
        self.assertEqual(len(disagreements), 0)

        self.assertEqual(results[0]["final_risk"], "HIGH")
        self.assertEqual(results[0]["decision_source"], "RULE_HIGH_OVERRIDE")
        self.assertIsNone(results[0]["ml_prediction"])
        self.assertIsNone(results[0]["ml_confidence"])

        self.assertEqual(results[1]["final_risk"], "LOW")
        self.assertEqual(results[1]["decision_source"], "RULE_FALLBACK")

        self.assertEqual(results[2]["final_risk"], "MEDIUM")
        self.assertEqual(results[2]["decision_source"], "RULE_FALLBACK")

        # Single-row evaluation also degrades cleanly without raising
        single_res = engine.evaluate_hybrid_interaction(
            df_feats.iloc[2].to_dict(),
            {"risk_level": "MEDIUM", "risk_score": 0.45},
        )
        self.assertEqual(single_res["final_risk"], "MEDIUM")
        self.assertEqual(single_res["decision_source"], "RULE_FALLBACK")

        # Exported CSV has empty ML fields and ingests cleanly into Django RiskEvent
        hybrid_csv = out_dir / "hybrid_risk_events.csv"
        self.assertTrue(hybrid_csv.exists())
        with open(hybrid_csv, newline="") as fh:
            exported = list(csv.DictReader(fh))
        self.assertEqual(exported[0]["decision_source"], "RULE_HIGH_OVERRIDE")
        self.assertEqual(exported[1]["decision_source"], "RULE_FALLBACK")
        self.assertEqual(exported[1]["ml_prediction"], "")
        self.assertEqual(exported[1]["ml_confidence"], "")


class ProcessingJobRBACTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.operator = User.objects.create_user(
            username='job_rbac_op',
            password='password123',
            role=UserRole.TRAFFIC_OPERATOR,
        )
        self.authority = User.objects.create_user(
            username='job_rbac_auth',
            password='password123',
            role=UserRole.GOVERNMENT_AUTHORITY,
        )
        self.video = Video.objects.create(
            user=self.operator,
            filename='job_clip.mp4',
            status=VideoStatus.PROCESSING,
        )
        self.job = ProcessingJob.objects.create(
            video=self.video,
            status=JobStatus.PROCESSING,
        )

    def test_authority_can_read_jobs_but_gets_403_on_cancel(self):
        self.client.force_authenticate(user=self.authority)

        list_res = self.client.get('/api/jobs/')
        self.assertEqual(list_res.status_code, status.HTTP_200_OK)

        cancel_res = self.client.post(f'/api/jobs/{self.job.id}/cancel/')
        self.assertEqual(cancel_res.status_code, status.HTTP_403_FORBIDDEN)
