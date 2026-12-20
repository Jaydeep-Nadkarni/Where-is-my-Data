"""Where is my Data? integration hook for the CodeBharat seed app. Standard library only.

Disabled unless WIMD_ENABLED=1, in which case the seed app behaves exactly as originally shipped.

When enabled:
  emit()           reports an access/export/marketing event. It never blocks or breaks the request: events are
                   sent on a background thread and kept in a local spool file if the backend is unreachable.

Environment: WIMD_ENABLED, WIMD_BACKEND_URL (default http://127.0.0.1:4000), WIMD_SERVICE_TOKEN,
             WIMD_TIMEOUT_SECONDS (default 2), WIMD_SPOOL (default <seed dir>/wimd_spool.jsonl).
Personal data is not sent in events: only ids, counts, table and column names.
"""
import json, os, threading, time, uuid, urllib.request, urllib.error
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
ENABLED = os.environ.get("WIMD_ENABLED") == "1"
BACKEND = os.environ.get("WIMD_BACKEND_URL", "http://127.0.0.1:4000").rstrip("/")
TOKEN = os.environ.get("WIMD_SERVICE_TOKEN", "")
TIMEOUT = float(os.environ.get("WIMD_TIMEOUT_SECONDS", "2"))
SPOOL = os.environ.get("WIMD_SPOOL", os.path.join(HERE, "wimd_spool.jsonl"))
_spool_lock = threading.Lock()


def _post(path, body, method="POST"):
    req = urllib.request.Request(BACKEND + "/api/v1" + path, data=json.dumps(body).encode(), method=method,
                                 headers={"Content-Type": "application/json", "Authorization": "Bearer " + TOKEN})
    with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
        return resp.status, json.loads(resp.read() or b"null")




def _envelope(event_type, payload, actor_id):
    return {"event_id": str(uuid.uuid4()), "source": "seed_hook", "type": event_type,
            "occurred_at": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
            # The seed app has no authentication, so its staff ids are claims, never verified identities.
            "actor": {"type": "staff" if actor_id else "unknown", "id": actor_id or "unknown", "verified": False},
            "evidence_level": 3, "payload": payload}


def _spool(events):
    with _spool_lock, open(SPOOL, "a", encoding="utf-8") as f:
        for e in events:
            f.write(json.dumps(e) + "\n")


def _drain_spool():
    with _spool_lock:
        if not os.path.exists(SPOOL):
            return []
        with open(SPOOL, encoding="utf-8") as f:
            pending = [json.loads(line) for line in f if line.strip()]
        os.remove(SPOOL)
        return pending


def _send(events):
    batch = _drain_spool() + events
    for i in range(0, len(batch), 100):
        chunk = batch[i:i + 100]
        try:
            status, _ = _post("/internal/events", {"events": chunk})
            if status != 202:
                raise RuntimeError("status %s" % status)
        except Exception:
            _spool(batch[i:])  # keep everything not yet delivered; event_id makes replays idempotent
            return False
    return True


def emit(event_type, payload, actor_id=None, wait=False):
    if not ENABLED or not TOKEN:
        return None
    e = _envelope(event_type, payload, actor_id)
    if wait:
        return _send([e])
    threading.Thread(target=_send, args=([e],), daemon=True).start()
    return None
