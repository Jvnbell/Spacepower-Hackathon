"""NOAA SWPC live feeds with an on-disk cache so the tool keeps working offline."""
import json
import os
import pathlib
import time
from datetime import datetime, timezone
from statistics import mean

import httpx

from .scales import kp_to_ap

DATA = pathlib.Path(__file__).resolve().parents[1] / "data"
CACHE = DATA / "live_cache"
SWPC = os.environ.get("SWPC_BASE_URL", "https://services.swpc.noaa.gov")
OFFLINE = os.environ.get("OFFLINE", "0") == "1"
TTL_S = 300

FEEDS = {
    "kp": "/products/noaa-planetary-k-index.json",
    "kp_forecast": "/products/noaa-planetary-k-index-forecast.json",
    "xray": "/json/goes/primary/xrays-1-day.json",
    "protons": "/json/goes/primary/integral-protons-1-day.json",
    "electrons": "/json/goes/primary/integral-electrons-1-day.json",
    "f107": "/json/f107_cm_flux.json",
    "wind": "/json/rtsw/rtsw_wind_1m.json",
    "mag": "/json/rtsw/rtsw_mag_1m.json",
    "scales": "/products/noaa-scales.json",
}

_mem: dict[str, tuple[float, object, str]] = {}


def feed(name: str) -> tuple[object, str]:
    """Return (payload, provenance) where provenance is 'live' or 'cache'."""
    now = time.time()
    if name in _mem and now - _mem[name][0] < TTL_S:
        return _mem[name][1], _mem[name][2]
    path = CACHE / f"{name}.json"
    if not OFFLINE:
        try:
            r = httpx.get(SWPC + FEEDS[name], timeout=10)
            r.raise_for_status()
            data = r.json()
            CACHE.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(data))
            _mem[name] = (now, data, "live")
            return data, "live"
        except (httpx.HTTPError, ValueError):
            pass
    data = json.loads(path.read_text()) if path.exists() else []
    _mem[name] = (now, data, "cache")
    return data, "cache"


def _parse_time(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", "")).replace(tzinfo=timezone.utc)


def _latest(rows, energy: str):
    rows = [r for r in rows if r.get("energy") == energy and r.get("flux") is not None]
    return rows[-1] if rows else None


def live_env() -> dict:
    kp_rows, kp_src = feed("kp")
    xray, _ = feed("xray")
    protons, _ = feed("protons")
    electrons, _ = feed("electrons")
    f107_rows, _ = feed("f107")
    wind, _ = feed("wind")
    mag, _ = feed("mag")

    last = kp_rows[-1] if kp_rows else {"time_tag": datetime.now(timezone.utc).isoformat(), "Kp": 2.0}
    aps = [r.get("a_running") or kp_to_ap(r["Kp"]) for r in kp_rows[-3:]] or [kp_to_ap(last["Kp"])]
    x = _latest(xray, "0.1-0.8nm")
    p = _latest(protons, ">=10 MeV")
    e = _latest(electrons, ">=2 MeV")
    fluxes = [r["flux"] for r in f107_rows if r.get("flux")]
    w = next((r for r in reversed(wind) if r.get("active") and r.get("proton_speed")), None)
    m = next((r for r in reversed(mag) if r.get("active") and r.get("bz_gsm") is not None), None)
    return {
        "time": _parse_time(last["time_tag"]).isoformat(),
        "kp": float(last["Kp"]),
        "ap": float(mean(aps)),
        "f107": float(fluxes[0]) if fluxes else 120.0,
        "f107a": float(mean(fluxes)) if fluxes else 120.0,
        "xray_flux": x["flux"] if x else None,
        "proton_pfu": p["flux"] if p else None,
        "electron_pfu": e["flux"] if e else None,
        "sw_speed": w["proton_speed"] if w else None,
        "sw_density": w["proton_density"] if w else None,
        "bz": m["bz_gsm"] if m else None,
        "source": "NOAA SWPC " + ("live" if kp_src == "live" else "cached snapshot"),
    }


def kp_series() -> list[dict]:
    rows, _ = feed("kp_forecast")
    return [{"time": _parse_time(r["time_tag"]).isoformat(), "kp": float(r["kp"]), "kind": r.get("observed")} for r in rows]


def outlook(now_iso: str) -> dict:
    now = datetime.fromisoformat(now_iso)
    predicted = [r for r in kp_series() if r["kind"] == "predicted"]
    scales, _ = feed("scales")
    days = []
    for key in ("1", "2", "3"):
        d = scales.get(key) if isinstance(scales, dict) else None
        if d:
            days.append({
                "date": d["DateStamp"],
                "r1_r2_prob": _num(d["R"].get("MinorProb")),
                "r3_plus_prob": _num(d["R"].get("MajorProb")),
                "s1_plus_prob": _num(d["S"].get("Prob")),
                "g_scale": _num(d["G"].get("Scale")),
            })
    peak = max(predicted, key=lambda r: r["kp"]) if predicted else None
    return {
        "peak_kp": peak["kp"] if peak else None,
        "peak_time": peak["time"] if peak else None,
        "lead_hours": round((datetime.fromisoformat(peak["time"]) - now).total_seconds() / 3600, 1) if peak else None,
        "days": days,
        "source": "NOAA SWPC 3-day Kp forecast and Space Weather Scales outlook",
    }


def _num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None
