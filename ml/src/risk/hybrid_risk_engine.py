"""
hybrid_risk_engine.py — RoadSentinel AI, Phase 11
Safety-First Hybrid Risk Assessment Engine.

Combines physical rule-based heuristic scores with ML model predictions.

Hybrid Decision Logic:
  1. RULE_HIGH_OVERRIDE: If rule_based_risk == "HIGH", final_risk = "HIGH"
     (Safety guardrail protecting against 0% ML HIGH recall).
  2. ML: If ml_confidence >= threshold (default 0.70), final_risk = ml_prediction.
  3. RULE_FALLBACK: Otherwise, fall back to rule_based_risk.

Logs explicit decision sources and exports disagreements to hybrid_disagreements.csv.
"""

import os
import sys
import csv
import json
import logging
import pickle
import pandas as pd
from pathlib import Path

try:
    from xgboost.core import XGBoostError
except ImportError:
    class XGBoostError(Exception):
        pass

logger = logging.getLogger(__name__)

# Paths
BASE_DIR     = Path(__file__).resolve().parent.parent.parent
HYBRID_DIR   = BASE_DIR / "outputs" / "hybrid"
DISAGREE_CSV = HYBRID_DIR / "hybrid_disagreements.csv"
REPORT_JSON  = HYBRID_DIR / "hybrid_report.json"

sys.path.insert(0, str(BASE_DIR / "src"))
from ml.predict_risk import RiskPredictor

DEFAULT_CONFIDENCE_THRESHOLD = 0.70

ML_TO_RISK_LEVEL = {
    "SAFE": "LOW",
    "LOW": "LOW",
    "MEDIUM_RISK": "MEDIUM",
    "MEDIUM": "MEDIUM",
    "HIGH_RISK": "HIGH",
    "HIGH": "HIGH",
}

DISAGREE_COLS = [
    "event_id", "v1_id", "v2_id", "frame_id", "rule_based_risk",
    "ml_prediction", "ml_confidence", "final_risk", "decision_source",
    "TTC", "distance", "closing_speed", "risk_score",
]

HYBRID_EVENT_COLS = [
    "event_id",
    "timestamp",
    "start_time",
    "end_time",
    "frame_id",
    "v1_id",
    "v1_class",
    "v2_id",
    "v2_class",
    "distance",
    "minimum_distance",
    "relative_speed",
    "closing_speed",
    "ttc",
    "trajectory_crossing",
    "approaching",
    "heading_difference",
    "risk_score",
    "risk_level",
    "ttc_score",
    "distance_score",
    "closing_speed_score",
    "trajectory_score",
    "heading_score",
    "risk_reasons",
    "ml_prediction",
    "ml_confidence",
    "final_risk",
    "decision_source",
]


def normalize_ml_label(label):
    """Normalize ML risk labels (SAFE/MEDIUM_RISK/HIGH_RISK) to LOW/MEDIUM/HIGH."""
    if label is None:
        return "LOW"
    key = str(label).strip().upper()
    return ML_TO_RISK_LEVEL.get(key, key)


def _clean_csv_val(val):
    """Convert NaN/None values to empty string for clean CSV export."""
    if val is None or pd.isna(val):
        return ""
    return val


class HybridRiskEngine:
    def __init__(self, confidence_threshold=DEFAULT_CONFIDENCE_THRESHOLD, output_dir=None, **predictor_kwargs):
        self.confidence_threshold = confidence_threshold
        self.output_dir = Path(output_dir) if output_dir is not None else HYBRID_DIR
        self.output_dir.mkdir(parents=True, exist_ok=True)
        self.disagree_csv = self.output_dir / "hybrid_disagreements.csv"
        self.hybrid_events_csv = self.output_dir / "hybrid_risk_events.csv"

        try:
            self.predictor = RiskPredictor(**predictor_kwargs)
        except (
            FileNotFoundError,
            XGBoostError,
            pickle.UnpicklingError,
            EOFError,
            AttributeError,
            ImportError,
            ValueError,
            OSError,
            KeyError,
            IndexError,
            TypeError,
            RuntimeError,
        ) as exc:
            logger.warning(
                "ML RiskPredictor could not be loaded (%s: %s). Falling back to rule-based decisions.",
                type(exc).__name__,
                exc,
            )
            self.predictor = None

    @staticmethod
    def normalize_label(label):
        return normalize_ml_label(label)

    def set_confidence_threshold(self, threshold):
        self.confidence_threshold = threshold

    def _combine_rule_and_ml(self, feature_dict, rule_output, ml_res):
        """Apply safety-first hybrid decision logic to a rule output and optional ML prediction."""
        rule_risk = normalize_ml_label(rule_output.get("risk_level", "LOW"))

        if ml_res is None:
            ml_pred = None
            ml_conf = None
            ml_probs = {}
            if rule_risk == "HIGH":
                final_risk = "HIGH"
                source = "RULE_HIGH_OVERRIDE"
            else:
                final_risk = rule_risk
                source = "RULE_FALLBACK"
            is_disagreement = False
        else:
            ml_pred = ml_res["prediction"]
            ml_pred_normalized = normalize_ml_label(ml_pred)
            ml_conf = ml_res["confidence"]
            ml_probs = ml_res["probabilities"]

            if rule_risk == "HIGH":
                final_risk = "HIGH"
                source = "RULE_HIGH_OVERRIDE"
            elif ml_conf >= self.confidence_threshold:
                final_risk = ml_pred_normalized
                source = "ML"
            else:
                final_risk = rule_risk
                source = "RULE_FALLBACK"

            is_disagreement = (rule_risk != ml_pred_normalized)

        return {
            "v1_id"          : int(feature_dict.get("v1_id", 0)),
            "v2_id"          : int(feature_dict.get("v2_id", 0)),
            "frame_id"       : int(feature_dict.get("frame_id", 0)),
            "rule_based_risk": rule_risk,
            "ml_prediction"  : ml_pred,
            "ml_confidence"  : ml_conf,
            "ml_probabilities": ml_probs,
            "final_risk"     : final_risk,
            "decision_source": source,
            "is_disagreement": is_disagreement,
        }

    def evaluate_hybrid_interaction(self, feature_dict, rule_output):
        """
        Evaluates a single vehicle interaction using both Rule Engine and ML Model.

        Args:
            feature_dict (dict): Physical kinematics and class features.
            rule_output (dict): Rule engine output containing 'risk_level' (LOW, MEDIUM, HIGH) and 'risk_score'.

        Returns:
            dict: Complete hybrid assessment.
        """
        ml_res = self.predictor.predict_single(feature_dict) if self.predictor is not None else None
        return self._combine_rule_and_ml(feature_dict, rule_output, ml_res)

    def _write_disagreements_csv(self, disagreements):
        with open(self.disagree_csv, "w", newline="") as fh:
            writer = csv.DictWriter(fh, fieldnames=DISAGREE_COLS)
            writer.writeheader()
            for d in disagreements:
                writer.writerow({c: d.get(c, "") for c in DISAGREE_COLS})

    def _write_hybrid_events_csv(self, hybrid_event_rows, rule_rows):
        fieldnames = list(HYBRID_EVENT_COLS)
        seen = set(fieldnames)
        for r in rule_rows:
            for k in r.keys():
                if k not in seen:
                    fieldnames.append(k)
                    seen.add(k)

        with open(self.hybrid_events_csv, "w", newline="") as fh:
            writer = csv.DictWriter(fh, fieldnames=fieldnames)
            writer.writeheader()
            for row in hybrid_event_rows:
                writer.writerow({c: row.get(c, "") for c in fieldnames})

    def process_feature_dataframe(self, df_feats, rule_rows):
        """Processes a batch dataframe of interaction features and rule outputs."""
        results = []
        disagreements = []
        hybrid_event_rows = []

        rule_by_pair_frame = {}
        for r in rule_rows:
            v1 = int(r.get("v1_id", r.get("vehicle_1", 0)))
            v2 = int(r.get("v2_id", r.get("vehicle_2", 0)))
            raw_fid = r.get("frame_id")
            fid = int(raw_fid) if raw_fid not in (None, "") else None
            rule_by_pair_frame[(v1, v2, fid)] = r

        if df_feats is None or len(df_feats) == 0:
            self._write_disagreements_csv(disagreements)
            self._write_hybrid_events_csv(hybrid_event_rows, rule_rows)
            return results, disagreements

        # Single vectorized batch ML inference call (or graceful rule fallback if model unavailable)
        records = df_feats.to_dict(orient="records")
        ml_predictions = (
            self.predictor.predict_batch(df_feats)
            if self.predictor is not None
            else [None] * len(records)
        )

        for idx, (row, ml_res) in enumerate(zip(records, ml_predictions)):
            v1, v2, fid = int(row["v1_id"]), int(row["v2_id"]), int(row["frame_id"])
            r_out = (
                rule_by_pair_frame.get((v1, v2, fid))
                or rule_by_pair_frame.get((v1, v2, None))
                or {"risk_level": "LOW", "risk_score": 0.0}
            )

            res = self._combine_rule_and_ml(row, r_out, ml_res)

            raw_event_id = r_out.get("event_id")
            event_id_val = raw_event_id if raw_event_id not in (None, "") else (idx + 1)

            ts_val = _clean_csv_val(r_out.get("timestamp", row.get("timestamp", "")))
            raw_start = r_out.get("start_time")
            start_val = raw_start if raw_start not in (None, "") else ts_val
            end_val = r_out.get("end_time", "")
            if end_val in (None, "") and start_val not in (None, ""):
                try:
                    end_val = round(float(start_val) + 1.0, 4)
                except (TypeError, ValueError):
                    end_val = ""

            dist_val = _clean_csv_val(r_out.get("distance", row.get("distance", "")))
            raw_min_dist = r_out.get("minimum_distance")
            min_dist_val = _clean_csv_val(raw_min_dist) if raw_min_dist not in (None, "") else dist_val
            ttc_val = _clean_csv_val(r_out.get("ttc", row.get("ttc", "")))
            cs_val = _clean_csv_val(r_out.get("closing_speed", row.get("closing_speed", "")))
            rel_spd_val = _clean_csv_val(r_out.get("relative_speed", row.get("relative_speed", "")))
            risk_score_val = _clean_csv_val(r_out.get("risk_score", 0.0))
            if risk_score_val == "":
                risk_score_val = 0.0

            res["event_id"] = event_id_val
            res["TTC"] = ttc_val
            res["distance"] = dist_val
            res["closing_speed"] = cs_val
            res["risk_score"] = risk_score_val

            results.append(res)
            if res["is_disagreement"]:
                disagreements.append(res)

            event_row = dict(r_out)
            event_row.update({
                "event_id": event_id_val,
                "timestamp": ts_val,
                "start_time": start_val,
                "end_time": end_val,
                "frame_id": fid,
                "v1_id": v1,
                "v1_class": _clean_csv_val(r_out.get("v1_class", row.get("v1_class", ""))),
                "v2_id": v2,
                "v2_class": _clean_csv_val(r_out.get("v2_class", row.get("v2_class", ""))),
                "distance": dist_val,
                "minimum_distance": min_dist_val,
                "relative_speed": rel_spd_val,
                "closing_speed": cs_val,
                "ttc": ttc_val,
                "trajectory_crossing": _clean_csv_val(r_out.get("trajectory_crossing", row.get("trajectory_crossing", ""))),
                "approaching": _clean_csv_val(r_out.get("approaching", row.get("approaching", ""))),
                "heading_difference": _clean_csv_val(r_out.get("heading_difference", row.get("heading_difference", ""))),
                "risk_score": risk_score_val,
                "risk_level": res["rule_based_risk"],
                "ttc_score": _clean_csv_val(r_out.get("ttc_score", "")),
                "distance_score": _clean_csv_val(r_out.get("distance_score", "")),
                "closing_speed_score": _clean_csv_val(r_out.get("closing_speed_score", "")),
                "trajectory_score": _clean_csv_val(r_out.get("trajectory_score", "")),
                "heading_score": _clean_csv_val(r_out.get("heading_score", "")),
                "risk_reasons": r_out.get("risk_reasons", r_out.get("risk_reason", "")),
                "ml_prediction": _clean_csv_val(res["ml_prediction"]),
                "ml_confidence": _clean_csv_val(res["ml_confidence"]),
                "final_risk": res["final_risk"],
                "decision_source": res["decision_source"],
            })
            hybrid_event_rows.append(event_row)

        self._write_disagreements_csv(disagreements)
        self._write_hybrid_events_csv(hybrid_event_rows, rule_rows)

        return results, disagreements


if __name__ == "__main__":
    engine = HybridRiskEngine(confidence_threshold=0.70)
    sample_feat = {
        "v1_id": 80, "v2_id": 83, "frame_id": 112,
        "distance": 133.4, "ttc": 1.85, "closing_speed": 72.1,
        "relative_speed": 72.4, "v1_speed": 35.0, "v2_speed": 22.0,
        "v1_acceleration": -2.0, "v2_acceleration": 1.0,
        "heading_difference": 8.7, "trajectory_crossing": 1.0,
        "approaching": 1.0, "v1_class": "car", "v2_class": "car"
    }
    # Test 1: Rule HIGH -> Override expected
    rule_out_high = {"risk_level": "HIGH", "risk_score": 0.70}
    res_high = engine.evaluate_hybrid_interaction(sample_feat, rule_out_high)
    print("\nTest 1 (Rule HIGH Override):")
    print(json.dumps(res_high, indent=2))

    # Test 2: Rule LOW, ML HIGH -> ML expected if conf >= 0.70
    rule_out_low = {"risk_level": "LOW", "risk_score": 0.02}
    res_low = engine.evaluate_hybrid_interaction(sample_feat, rule_out_low)
    print("\nTest 2 (ML Decision):")
    print(json.dumps(res_low, indent=2))
