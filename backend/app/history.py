"""CelesTrak space weather history (daily Kp/ap/F10.7 since 1957) for replaying any past storm."""
import csv
import os
import pathlib
import time
from datetime import date, timedelta
from functools import lru_cache

import httpx

from . import cachemeta

PATH = pathlib.Path(__file__).resolve().parents[1] / "data" / "history" / "SW-All.csv"
URL = os.environ.get("CELESTRAK_BASE_URL", "https://celestrak.org") + "/SpaceData/SW-All.csv"
OFFLINE = os.environ.get("OFFLINE", "0") == "1"
LABEL = "CelesTrak space weather history (Kp, ap, F10.7 since 1957)"
SOURCE = "CelesTrak SW-All.csv (celestrak.org/SpaceData), observed rows"
TTL_S = 2 * 3600  # CelesTrak refuses a repeat of the same download within 2 hours
RETRY_S = 15 * 60
MAX_DAYS = 14
PREFIX = "sw-"
PRESETS = [
    ("2003-10-28", 7, "Halloween storms (Oct 2003)"),
    ("2015-03-16", 6, "St Patrick's Day storm (Mar 2015)"),
    ("2000-07-13", 6, "Bastille Day storm (Jul 2000)"),
    ("1989-03-11", 6, "Quebec blackout storm (Mar 1989)"),
]
_status = {"status": "cache", "error": None}
_last_try = [0.0]


def _age_s() -> float | None:
    return cachemeta.age_s(PATH.parent, "sw_all")


def refresh() -> None:
    age = _age_s()
    if OFFLINE or (PATH.exists() and age is not None and age < TTL_S) or time.time() - _last_try[0] < RETRY_S:
        return
    _last_try[0] = time.time()
    try:
        with httpx.Client(transport=httpx.HTTPTransport(local_address="0.0.0.0"), timeout=30,
                          headers={"User-Agent": "space-weather-and-object-impact-modeling"}) as c:
            r = c.get(URL)
        r.raise_for_status()
        if not r.text.startswith("DATE,"):
            raise ValueError("unexpected SW-All.csv header")
        PATH.parent.mkdir(parents=True, exist_ok=True)
        PATH.write_text(r.text)
        cachemeta.mark(PATH.parent, "sw_all")
        rows.cache_clear()
        _status.update(status="live", error=None)
    except (httpx.HTTPError, ValueError) as e:
        _status.update(status="cache", error=f"{type(e).__name__}: {e}"[:160])


@lru_cache(maxsize=1)
def rows() -> dict[str, dict]:
    if not PATH.exists():
        return {}
    with PATH.open(newline="") as f:
        return {r["DATE"]: r for r in csv.DictReader(f)}


def source_health() -> dict:
    data = rows()
    obs = [d for d, r in data.items() if r["F10.7_DATA_TYPE"] in ("OBS", "INT")]
    age = _age_s()
    return {"id": "celestrak_sw", "label": LABEL, "url": URL,
            "status": "unavailable" if not data else "cache (fresh)" if _status["status"] == "cache" and age is not None and age < TTL_S else _status["status"],
            "fetched_at": cachemeta.fetched_at(PATH.parent, "sw_all") if PATH.exists() else None,
            "observed": max(obs) if obs else None, "error": _status["error"]}


def observed_range() -> tuple[str, str] | None:
    obs = [d for d, r in rows().items() if r["F10.7_DATA_TYPE"] in ("OBS", "INT") and r["KP1"]]
    return (min(obs), max(obs)) if obs else None


def event_id(start: str, days: int) -> str:
    return f"{PREFIX}{start}-{days}"


def parse_id(eid: str) -> tuple[str, int]:
    start, days = eid[len(PREFIX):].rsplit("-", 1)
    date.fromisoformat(start)
    return start, int(days)


def build_event(eid: str) -> dict:
    """Event in the same shape as data/events/*.json, built from observed rows only."""
    start, days = parse_id(eid)
    if not 1 <= days <= MAX_DAYS:
        raise KeyError(f"days must be 1-{MAX_DAYS}")
    data = rows()
    d0 = date.fromisoformat(start)
    steps = []
    for n in range(days):
        day = (d0 + timedelta(days=n)).isoformat()
        r = data.get(day)
        if r is None or r["F10.7_DATA_TYPE"] not in ("OBS", "INT") or not r["KP1"] or not r["F10.7_OBS"]:
            raise KeyError(f"no observed space weather for {day}")
        for i in range(8):
            steps.append({"time": f"{day}T{3 * i:02d}:00:00Z", "kp": round(int(r[f"KP{i + 1}"]) / 10, 3),
                          "ap": float(r[f"AP{i + 1}"]), "f107": float(r["F10.7_OBS"]),
                          "f107a": float(r["F10.7_OBS_LAST81"] or r["F10.7_OBS"])})
    peak = max(steps, key=lambda s: s["kp"])
    title = next((t for s, n, t in PRESETS if s == start and n == days), f"Custom replay from {start} ({days} d)")
    end = (d0 + timedelta(days=days - 1)).isoformat()
    return {"id": eid, "title": title, "start": start, "end": end,
            "summary": f"Observed 3-hourly Kp/ap and daily F10.7 for {start} to {end}. Peak Kp {peak['kp']:.1f} at {peak['time'][:16]}Z. "
                       "No flare or proton data in this archive, so only geomagnetic effects are assessed.",
            "annotations": [{"time": peak["time"], "label": f"Peak Kp {peak['kp']:.1f}"}],
            "deployment_asset": None, "sources": [SOURCE], "steps": steps}


def presets() -> list[dict]:
    out = []
    for start, days, title in PRESETS:
        try:
            ev = build_event(event_id(start, days))
        except KeyError:
            continue
        out.append({k: ev[k] for k in ("id", "title", "start", "end", "summary")})
    return out
