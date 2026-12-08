"""Download times for cached feeds, kept in a meta.json beside each cache.

File modification times reset on every clone or image build, which made bundled snapshots look
freshly downloaded; the recorded time keeps their real age.
"""
import json
import pathlib
from datetime import datetime, timezone


def read(folder: pathlib.Path) -> dict:
    p = folder / "meta.json"
    return json.loads(p.read_text()) if p.exists() else {}


def fetched_at(folder: pathlib.Path, name: str) -> str | None:
    return read(folder).get(name, {}).get("fetched_at")


def age_s(folder: pathlib.Path, name: str) -> float | None:
    t = fetched_at(folder, name)
    return (datetime.now(timezone.utc) - datetime.fromisoformat(t)).total_seconds() if t else None


def mark(folder: pathlib.Path, name: str) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    m = read(folder)
    m[name] = {"fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
    (folder / "meta.json").write_text(json.dumps(m, indent=1))
