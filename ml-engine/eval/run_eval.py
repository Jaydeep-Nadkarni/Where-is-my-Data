"""Per-category precision/recall of the rules-v1 classifier on a SMALL hand-written set (eval/clauses.jsonl,
40 sentences written for this project). This is a sanity check, not a benchmark: the sentences were written by
the same team as the rules, so real-world accuracy will be lower. Run: python eval/run_eval.py [--llm]"""
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from wimd_ml.extract import CATEGORIES, classify  # noqa: E402
from wimd_ml import llm  # noqa: E402

METHOD = "llm" if "--llm" in sys.argv else "rules"
rows = [json.loads(l) for l in (pathlib.Path(__file__).parent / "clauses.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
if METHOD == "llm":
    labels = llm.classify_many([r["text"] for r in rows])
    if labels is None:
        sys.exit("LLM not configured or failed")
    preds = [set(labels[i]) for i in range(len(rows))]
else:
    preds = [set(classify(r["text"])) for r in rows]
stats = {c: {"tp": 0, "fp": 0, "fn": 0} for c in CATEGORIES}
for r, pred in zip(rows, preds):
    gold = set(r["labels"])
    for c in CATEGORIES:
        stats[c]["tp"] += c in pred and c in gold
        stats[c]["fp"] += c in pred and c not in gold
        stats[c]["fn"] += c in gold and c not in pred
out = {}
for c, s in stats.items():
    p = s["tp"] / (s["tp"] + s["fp"]) if s["tp"] + s["fp"] else None
    rc = s["tp"] / (s["tp"] + s["fn"]) if s["tp"] + s["fn"] else None
    out[c] = {"precision": round(p, 2) if p is not None else None, "recall": round(rc, 2) if rc is not None else None, **s}
tp, fp, fn = (sum(s[k] for s in stats.values()) for k in ("tp", "fp", "fn"))
summary = {"dataset": "eval/clauses.jsonl", "sentences": len(rows), "method": llm.METHOD + " (" + llm.config()["model"] + ")" if METHOD == "llm" else "rules-v1", "micro_precision": round(tp / (tp + fp), 2), "micro_recall": round(tp / (tp + fn), 2), "per_category": out}
(pathlib.Path(__file__).parent / ("results_llm.json" if METHOD == "llm" else "results.json")).write_text(json.dumps(summary, indent=1), encoding="utf-8")
print(json.dumps({k: summary[k] for k in ("sentences", "micro_precision", "micro_recall")}))
for c, v in out.items():
    print(f"{c:26} P={v['precision']} R={v['recall']}")
