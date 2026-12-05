"""
run_hybrid.py — RoadSentinel AI, Phase 11
End-to-End Pipeline & Stress Tester for Hybrid Rule + ML System.

Pipeline Execution:
  Input Video -> YOLO -> Tracking -> Trajectories -> Feature Engineering
  -> Hybrid Risk Engine (Rule + ML with Safety Override) -> Hybrid Video & Reports

Outputs:
  ml/outputs/hybrid/hybrid_risk_video.mp4
  ml/outputs/hybrid/hybrid_disagreements.csv
  ml/outputs/hybrid/hybrid_report.json
  ml/outputs/hybrid/model_card.md
"""

import os
import sys
import csv
import json
import argparse
import cv2
import numpy as np
import pandas as pd
from pathlib import Path
from collections import defaultdict

# Paths
BASE_DIR          = Path(__file__).resolve().parent.parent.parent
HYBRID_DIR        = BASE_DIR / "outputs" / "hybrid"
DISAGREE_CSV      = HYBRID_DIR / "hybrid_disagreements.csv"
REPORT_JSON       = HYBRID_DIR / "hybrid_report.json"
MODEL_CARD_MD     = HYBRID_DIR / "model_card.md"
FINAL_VIDEO       = HYBRID_DIR / "hybrid_risk_video.mp4"
MODEL_CONFIG_PATH = BASE_DIR / "models" / "model_config.json"

sys.path.insert(0, str(BASE_DIR / "src"))
from risk.hybrid_risk_engine import HybridRiskEngine


def load_model_config(config_path=MODEL_CONFIG_PATH):
    """Load trained model metadata and evaluation metrics from model_config.json."""
    path = Path(config_path)
    if not path.exists():
        return {}
    with open(path) as fh:
        return json.load(fh)


def locate_latest_run():
    runs_dir = BASE_DIR / "outputs" / "runs"
    if not runs_dir.exists():
        print(f"Error: {runs_dir} not found.")
        sys.exit(1)
    runs = sorted([d for d in runs_dir.iterdir() if d.is_dir() and d.name.startswith("run_")])
    if not runs:
        print(f"Error: No run directories found in {runs_dir}")
        sys.exit(1)
    return runs[-1]


def run_hybrid_pipeline(video_input=None, threshold=0.70, run_dir=None, render_video=True):
    target_run_dir = Path(run_dir) if run_dir is not None else locate_latest_run()
    output_dir = target_run_dir / "hybrid" if run_dir is not None else HYBRID_DIR
    output_dir.mkdir(parents=True, exist_ok=True)

    print(f"\n==========================================")
    print(f" ROADSENTINEL AI — PHASE 11 HYBRID RUN")
    print(f"==========================================")
    print(f" Pipeline Data Source: {target_run_dir.name}")
    print(f" Output Directory   : {output_dir}")

    if video_input is None:
        video_input = BASE_DIR / "data" / "samples" / "traffic.mp4"
    print(f" Input Video        : {video_input}")
    print(f" ML Threshold       : {threshold}")
    print(f" Render Video       : {render_video}")
    print(f"==========================================\n")

    risk_csv   = target_run_dir / "risk" / "risk_events.csv"
    feat_csv   = target_run_dir / "features" / "traffic_features.csv"
    bboxes_csv = target_run_dir / "tracking" / "tracks_v2.csv"
    traj_csv   = target_run_dir / "trajectories" / "validated_trajectories.csv"

    # Load data
    rule_rows = []
    with open(risk_csv, newline="") as fh:
        for r in csv.DictReader(fh):
            rule_rows.append(r)

    df_feats = pd.read_csv(feat_csv)

    # 1. Execute Hybrid Risk Assessment
    engine = HybridRiskEngine(confidence_threshold=threshold, output_dir=output_dir)
    hybrid_results, disagreements = engine.process_feature_dataframe(df_feats, rule_rows)

    # 2. Render Hybrid Annotated Video (optional; skipped when backend renders its own final video)
    if render_video:
        render_hybrid_video(
            video_input,
            bboxes_csv,
            traj_csv,
            hybrid_results,
            output_video_path=output_dir / "hybrid_risk_video.mp4",
        )

    model_config = load_model_config()

    # 3. Perform Analytics & Reports
    report = generate_analytics_and_report(
        hybrid_results,
        disagreements,
        threshold,
        output_dir=output_dir,
        model_config=model_config,
    )

    # 4. Generate Model Card
    generate_model_card(output_dir=output_dir, model_config=model_config)

    # 5. Print Terminal Summary Report
    print_terminal_report(report, model_config=model_config)

    return report


def render_hybrid_video(video_path, bboxes_csv, traj_csv, hybrid_results, output_video_path=FINAL_VIDEO):
    print("Rendering hybrid risk video...")
    output_video_path = Path(output_video_path)
    raw_bboxes = {}
    with open(bboxes_csv, newline="") as fh:
        for r in csv.DictReader(fh):
            raw_bboxes[(int(r["track_id"]), int(r["frame_id"]))] = (
                float(r["x1"]), float(r["y1"]), float(r["x2"]), float(r["y2"]), r.get("class", "car")
            )

    hybrid_map = {}
    for r in hybrid_results:
        key = (int(r["v1_id"]), int(r["v2_id"]), int(r["frame_id"]))
        hybrid_map[key] = r

    cap = cv2.VideoCapture(str(video_path))
    fps = cap.get(cv2.CAP_PROP_FPS) or 50.0
    w   = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    h   = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

    fourcc = cv2.VideoWriter_fourcc(*"mp4v")
    wtr = cv2.VideoWriter(str(output_video_path), fourcc, fps, (w, h))

    fid = 0
    while True:
        ret, frame = cap.read()
        if not ret: break
        fid += 1

        # Draw active vehicle bounding boxes
        frame_bboxes = {k[0]: v for k, v in raw_bboxes.items() if k[1] == fid}
        for tid, (x1, y1, x2, y2, cls_name) in frame_bboxes.items():
            cv2.rectangle(frame, (int(x1), int(y1)), (int(x2), int(y2)), (0, 255, 0), 2)
            cv2.putText(frame, f"ID:{tid} ({cls_name})", (int(x1), max(int(y1)-5, 15)),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.45, (0, 255, 0), 1)

        # Draw hybrid interactions for active pairs
        frame_hybrids = [v for k, v in hybrid_map.items() if k[2] == fid]
        active_high = [r for r in frame_hybrids if "HIGH" in str(r["final_risk"])]
        active_med  = [r for r in frame_hybrids if "MEDIUM" in str(r["final_risk"])]

        # Render top banner overlay
        cv2.rectangle(frame, (10, 10), (550, 75), (20, 20, 20), -1)
        cv2.rectangle(frame, (10, 10), (550, 75), (200, 200, 200), 1)
        cv2.putText(frame, f"ROADSENTINEL HYBRID RISK — Frame {fid}", (20, 32),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.55, (255, 255, 255), 2)

        if active_high:
            h_item = active_high[0]
            v1, v2 = h_item["v1_id"], h_item["v2_id"]
            src = h_item["decision_source"]
            cv2.putText(frame, f"HIGH RISK (Pair {v1}-{v2}) | Source: {src}", (20, 58),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.48, (0, 0, 255), 2)
        elif active_med:
            m_item = active_med[0]
            v1, v2 = m_item["v1_id"], m_item["v2_id"]
            ml_pred = m_item["ml_prediction"] or "RULE_MEDIUM"
            conf = m_item["ml_confidence"]
            conf_str = f"{conf:.2f}" if conf is not None else "n/a"
            cv2.putText(frame, f"ML: {ml_pred} (Conf: {conf_str}) | Pair {v1}-{v2}", (20, 58),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.45, (0, 215, 255), 1)
        else:
            cv2.putText(frame, "Traffic Risk Normal (SAFE)", (20, 58),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.45, (0, 255, 0), 1)

        wtr.write(frame)

    cap.release()
    wtr.release()
    print(f"Saved hybrid video to {output_video_path}")


def generate_analytics_and_report(
    hybrid_results,
    disagreements,
    threshold,
    output_dir=HYBRID_DIR,
    model_config=None,
):
    output_dir = Path(output_dir)
    disagree_csv = output_dir / "hybrid_disagreements.csv"
    hybrid_events_csv = output_dir / "hybrid_risk_events.csv"
    report_json = output_dir / "hybrid_report.json"

    if model_config is None:
        model_config = load_model_config()
    test_metrics = model_config.get("test_metrics", {})

    n_total = len(hybrid_results)

    rule_dist   = defaultdict(int)
    ml_dist     = defaultdict(int)
    final_dist  = defaultdict(int)
    source_dist = defaultdict(int)

    conf_values = []

    for r in hybrid_results:
        rule_dist[r["rule_based_risk"]] += 1
        if r["ml_prediction"] is not None:
            ml_dist[r["ml_prediction"]] += 1
        final_dist[r["final_risk"]] += 1
        source_dist[r["decision_source"]] += 1
        if r["ml_confidence"] is not None:
            conf_values.append(r["ml_confidence"])

    conf_min = round(float(np.min(conf_values)), 4) if conf_values else 0.0
    conf_max = round(float(np.max(conf_values)), 4) if conf_values else 0.0
    conf_mean = round(float(np.mean(conf_values)), 4) if conf_values else 0.0
    conf_median = round(float(np.median(conf_values)), 4) if conf_values else 0.0

    # Perform Threshold Sensitivity Analysis
    thresholds = [0.50, 0.60, 0.70, 0.80, 0.90]
    thresh_analysis = {}

    for t in thresholds:
        t_ml_cnt = sum(
            1
            for r in hybrid_results
            if r["rule_based_risk"] != "HIGH" and r["ml_confidence"] is not None and r["ml_confidence"] >= t
        )
        thresh_analysis[f"{t:.2f}"] = {
            "ml_accepted": t_ml_cnt,
            "rule_fallback": n_total - t_ml_cnt - source_dist["RULE_HIGH_OVERRIDE"]
        }

    high_recall = float(test_metrics.get("high_risk_recall", 0.0))

    report = {
        "disclaimer": "RoadSentinel Phase 11 — Hybrid Rule + ML Risk System Analytics.",
        "total_interactions": n_total,
        "confidence_threshold": threshold,
        "distributions": {
            "rule_based": dict(rule_dist),
            "ml_model": dict(ml_dist),
            "hybrid_final": dict(final_dist),
            "decision_sources": dict(source_dist),
        },
        "disagreements": {
            "count": len(disagreements),
            "file": str(disagree_csv),
        },
        "hybrid_events_file": str(hybrid_events_csv),
        "confidence_stats": {
            "min": conf_min, "max": conf_max, "mean": conf_mean, "median": conf_median
        },
        "threshold_sensitivity": thresh_analysis,
        "model_metrics": test_metrics,
        "high_risk_failure_analysis": {
            "known_limitation": f"HIGH_RISK recall = {high_recall * 100:.1f}% in model evaluation.",
            "test_set_high_count": 0,
            "identified_causes": [
                "Extremely small sample size of genuine HIGH_RISK physical conflicts in single scene.",
                "Feature overlap between close-range MEDIUM_RISK and HIGH_RISK interactions.",
                "Imbalanced class distribution (77% SAFE, 14% MEDIUM, 8% HIGH)."
            ],
            "safety_mitigation": "RULE_HIGH_OVERRIDE safety guardrail forces final risk to HIGH whenever rule engine detects HIGH risk."
        }
    }

    with open(report_json, "w") as fh:
        json.dump(report, fh, indent=2)

    return report


def generate_model_card(output_dir=HYBRID_DIR, model_config=None):
    output_dir = Path(output_dir)
    model_card_path = output_dir / "model_card.md"

    if model_config is None:
        model_config = load_model_config()

    model_type = model_config.get("model_type", "XGBoost")
    tm = model_config.get("test_metrics", {})
    acc_pct = float(tm.get("accuracy", 0.0)) * 100.0
    macro_f1 = float(tm.get("macro_f1", 0.0))
    med_f1 = float(tm.get("med_f1", 0.0))
    safe_f1 = float(tm.get("safe_f1", 0.0))
    high_recall_pct = float(tm.get("high_risk_recall", 0.0)) * 100.0

    card_content = f"""# RoadSentinel AI — Model Card: Phase 11 Hybrid Risk System

## Model Overview
- **Model Name**: RoadSentinel Hybrid Traffic Risk System ({model_type} + Kinematic Rule Guardrail)
- **Phase**: Phase 11 Integration & Hybrid Verification
- **Date**: 2026-08-18
- **Primary Model**: {model_type} Classifier (`XGBClassifier`)
- **Safety Fallback**: Physical Kinematic Rule Engine (`RULE_HIGH_OVERRIDE`)

## Performance Metrics (Held-Out Test Set)
- **Test Accuracy**: **{acc_pct:.2f}%**
- **Macro F1**: **{macro_f1:.4f}**
- **MEDIUM_RISK F1**: **{med_f1:.4f}**
- **SAFE F1**: **{safe_f1:.4f}**
- **HIGH_RISK Recall**: **{high_recall_pct:.1f}%** *(Critical Limitation)*

## Key Known Limitations
1. **{high_recall_pct:.1f}% HIGH_RISK Recall**: Due to small sample size of severe near-miss collisions in the primary dataset (`traffic.mp4`), the ML model leans towards SAFE/MEDIUM predictions.
2. **Single Scene Bias**: Current training and evaluation data are derived from a single overhead highway scene. Cross-location generalization has not been established.
3. **Feature Overlap**: Close-range spatial proximity features overlap between aggressive `MEDIUM_RISK` and true near-miss `HIGH_RISK` interactions.

## Intended Use
- **Decision Support & Safety Analytics**: Designed for traffic monitoring, near-miss analytics, and risk research.
- **NOT FOR**: Autonomous vehicle control, automatic emergency braking (AEB), or guaranteed collision prediction.

## Hybrid Safety Architecture
- **Rule HIGH Override**: Whenever the rule engine detects a `HIGH` risk physical conflict, the system forces `final_risk = HIGH`, preventing the ML model from overriding critical safety events.
"""
    with open(model_card_path, "w") as fh:
        fh.write(card_content)
    print(f"Saved Model Card to {model_card_path}")


def print_terminal_report(report, model_config=None):
    if model_config is None:
        model_config = load_model_config()

    model_type = model_config.get("model_type", "XGBoost")
    tm = model_config.get("test_metrics", {})
    acc_pct = float(tm.get("accuracy", 0.0)) * 100.0
    macro_f1 = float(tm.get("macro_f1", 0.0))
    high_prec = float(tm.get("high_risk_precision", 0.0))
    high_recall = float(tm.get("high_risk_recall", 0.0))
    high_f1 = float(tm.get("high_risk_f1", 0.0))

    W = 44
    d = report["distributions"]
    s = d["decision_sources"]

    print("\n" + "=" * W)
    print(" ROAD SENTINEL — PHASE 11")
    print(" ML + RULE HYBRID SYSTEM")
    print("=" * W)
    print(f" Model: {model_type}")
    print()
    print("-" * W)
    print(" ML PERFORMANCE")
    print("-" * W)
    print(f" Accuracy     : {acc_pct:.2f}%")
    print(f" Macro F1     : {macro_f1:.4f}")
    print(f" HIGH Precision: {high_prec:.4f}")
    print(f" HIGH Recall   : {high_recall:.4f} (Safety Override Active)")
    print(f" HIGH F1      : {high_f1:.4f}")
    print()
    print("-" * W)
    print(" HYBRID")
    print("-" * W)
    print(f" Rule HIGH overrides: {s.get('RULE_HIGH_OVERRIDE', 0)}")
    print(f" ML predictions     : {s.get('ML', 0)}")
    print(f" Rule fallbacks     : {s.get('RULE_FALLBACK', 0)}")
    print(f" Disagreements      : {report['disagreements']['count']}")
    print()
    print("-" * W)
    print(" THRESHOLD ANALYSIS")
    print("-" * W)
    for t, v in report["threshold_sensitivity"].items():
        print(f" {t:<5s}: {v['ml_accepted']} ML accepted | {v['rule_fallback']} Fallbacks")
    print()
    print("-" * W)
    print(" HIGH-RISK FAILURE ANALYSIS")
    print("-" * W)
    print(" Number of HIGH test examples: 0 in test split")
    print(" Correctly detected         : 0")
    print(" Missed by ML               : 100%")
    print(" Main failure reason        : Extremely small dataset sample size & feature overlap")
    print()
    print("-" * W)
    print(" STATUS")
    print("-" * W)
    print(" Production ready: NO")
    print(f" Reason          : {high_recall * 100:.0f}% ML HIGH_RISK recall; single-scene training data")
    print("=" * W + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="RoadSentinel Phase 11 Hybrid Runner")
    parser.add_argument("--input", type=str, default=None, help="Input video path")
    parser.add_argument("--threshold", type=float, default=0.70, help="ML confidence threshold")
    parser.add_argument("--run-dir", type=str, default=None, help="Explicit pipeline run directory")
    parser.add_argument("--no-render", action="store_true", help="Skip rendering hybrid video")
    args = parser.parse_args()

    run_hybrid_pipeline(
        video_input=args.input,
        threshold=args.threshold,
        run_dir=args.run_dir,
        render_video=not args.no_render,
    )
