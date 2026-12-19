"""Unsupervised anomaly scoring of per-actor activity windows with Isolation Forest.

Input rows are feature vectors that the backend computes deterministically from telemetry (e.g. records read,
distinct subjects, exports, sensitive fields, off-hours share). Output is a ranking aid for humans, never a
decision: scores are relative to the batch, there is no labelled ground truth, and nothing is auto-escalated.
"""
import numpy as np
from sklearn.ensemble import IsolationForest

FEATURES = ["events", "records", "distinct_subjects", "exports", "sensitive_fields", "off_hours_share"]
MIN_ROWS = 8


def score(rows, contamination=0.1, seed=7):
    if len(rows) < MIN_ROWS:
        return {"status": "insufficient_data", "min_rows": MIN_ROWS, "rows": len(rows), "results": []}
    X = np.array([[float(r["features"].get(f, 0.0)) for f in FEATURES] for r in rows])
    X = np.log1p(np.clip(X, 0, None))
    model = IsolationForest(n_estimators=200, contamination=contamination, random_state=seed).fit(X)
    raw = -model.score_samples(X)  # higher = more anomalous
    flags = model.predict(X) == -1
    lo, hi = float(raw.min()), float(raw.max())
    mu, sd = X.mean(axis=0), X.std(axis=0) + 1e-9
    out = []
    for r, s, f, x in zip(rows, raw, flags, X):
        z = (x - mu) / sd
        top = sorted(((FEATURES[i], round(float(z[i]), 2)) for i in range(len(FEATURES))), key=lambda t: -t[1])[:3]
        out.append({"key": r["key"], "score": round((float(s) - lo) / (hi - lo + 1e-9), 3), "flagged": bool(f), "drivers": [{"feature": k, "z": v} for k, v in top if v > 1]})
    out.sort(key=lambda o: -o["score"])
    return {"status": "ok", "model": "IsolationForest", "features": FEATURES, "rows": len(rows), "contamination": contamination, "results": out}
