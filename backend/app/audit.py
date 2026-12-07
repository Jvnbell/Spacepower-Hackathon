"""Append-only log of operator decisions on recommendations."""
import json
import os
import pathlib
from datetime import datetime, timezone

LOG = pathlib.Path(os.environ.get("AUDIT_LOG", pathlib.Path(__file__).resolve().parents[1] / "data" / "audit" / "decisions.jsonl"))


def record(entry: dict) -> dict:
    LOG.parent.mkdir(parents=True, exist_ok=True)
    row = {"recorded_at": datetime.now(timezone.utc).isoformat(), **entry}
    with LOG.open("a") as f:
        f.write(json.dumps(row) + "\n")
    return row


def recent(limit: int = 50) -> list[dict]:
    if not LOG.exists():
        return []
    return [json.loads(ln) for ln in LOG.read_text().splitlines()[-limit:]][::-1]
