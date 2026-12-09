"""Public launch schedule (Launch Library 2) joined with recently launched objects (CelesTrak GP/TLE)."""
import json
import math
import os
import pathlib
import time

import httpx

from . import cachemeta

CACHE = pathlib.Path(__file__).resolve().parents[1] / "data" / "launch_cache"
OFFLINE = os.environ.get("OFFLINE", "0") == "1"
LL2 = os.environ.get("LL2_BASE_URL", "https://ll.thespacedevs.com/2.3.0")
CELESTRAK = os.environ.get("CELESTRAK_BASE_URL", "https://celestrak.org")
TTL_S = 30 * 60  # LL2 free tier allows ~15 requests/hour; two feeds every 30 min use 4
CELESTRAK_TTL_S = 2 * 3600  # CelesTrak refuses a repeat of the same query within 2 hours (HTTP 403)
RETRY_S = 15 * 60  # do not hammer an unreachable server
MU_KM = 398600.4418
R_EARTH_KM = 6378.137

FEEDS = {
    "ll2_upcoming": (LL2 + "/launches/upcoming/?limit=60&mode=normal", "Launch Library 2 upcoming launches"),
    "ll2_previous": (LL2 + "/launches/previous/?limit=60&mode=normal", "Launch Library 2 recent launches"),
    "celestrak_last30": (CELESTRAK + "/NORAD/elements/gp.php?GROUP=last-30-days&FORMAT=json", "CelesTrak GP elements, objects launched in last 30 days"),
}
_status: dict[str, str] = {}
_last_try: dict[str, float] = {}

# Assumed insertion orbits by Launch Library orbit code. Operator can override every value in the UI.
ORBIT_PROFILES = {
    "VLEO": (250.0, True), "LEO": (400.0, True), "ISS": (400.0, True), "SSO": (500.0, True), "PO": (500.0, True),
    "GTO": (None, False), "GEO": (None, False), "Direct-GEO": (None, False), "MEO": (None, False), "HEO": (None, False),
    "Sub": (None, False), "TLI": (None, False), "Helio-N/A": (None, False),
}


def _get(name: str) -> tuple[object, str]:
    path = CACHE / f"{name}.json"
    age = cachemeta.age_s(CACHE, name)
    if path.exists() and age is not None and age < (CELESTRAK_TTL_S if name.startswith("celestrak") else TTL_S):
        _status[name] = "cache (fresh)"
        return json.loads(path.read_text()), "live"
    if not OFFLINE and time.time() - _last_try.get(name, 0) >= RETRY_S:
        _last_try[name] = time.time()
        try:
            # CelesTrak can stall over IPv6 from some networks; bind IPv4.
            with httpx.Client(transport=httpx.HTTPTransport(local_address="0.0.0.0"), timeout=20,
                              headers={"User-Agent": "space-weather-and-object-impact-modeling"}) as c:
                r = c.get(FEEDS[name][0])
            r.raise_for_status()
            data = r.json()
            CACHE.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(data))
            cachemeta.mark(CACHE, name)
            _status[name] = "live"
            return data, "live"
        except (httpx.HTTPError, ValueError):
            pass
    if path.exists():
        _status[name] = "cache (stale)"
        return json.loads(path.read_text()), "cache"
    _status[name] = "unavailable"
    return ([] if name.startswith("celestrak") else {"results": []}), "unavailable"


def source_health() -> list[dict]:
    out = []
    for name, (url, label) in FEEDS.items():
        if name not in _status:
            _get(name)
        out.append({"id": name, "label": label, "url": url, "status": _status[name],
                    "fetched_at": cachemeta.fetched_at(CACHE, name) if (CACHE / f"{name}.json").exists() else None})
    return out


def refresh() -> None:
    """Download any launch feed whose cache has expired."""
    for name in FEEDS:
        _get(name)


def _norm(r: dict) -> dict:
    mission = r.get("mission") or {}
    orbit = ((mission.get("orbit") or {}).get("abbrev")) or "N/A"
    name = r.get("name", "")
    alt, drag_relevant = ORBIT_PROFILES.get(orbit, (400.0, True))
    alt_note = f"Assumed {alt:.0f} km circular insertion for {orbit} (not published)" if alt else f"{orbit}: no extended low-altitude exposure"
    if orbit in ("N/A", "Unknown"):
        alt, drag_relevant, alt_note = 400.0, True, "Orbit not published; assumed 400 km LEO (low confidence)"
    if "starlink" in name.lower() and "starship" not in name.lower():
        alt, alt_note = 280.0, "Assumed ~280 km Starlink insertion orbit before orbit raising"
    pad = r.get("pad") or {}
    precision = (r.get("net_precision") or {}).get("abbrev") or (r.get("net_precision") or {}).get("name")
    return {
        "id": r.get("id"), "name": name, "net": r.get("net"), "window_start": r.get("window_start"),
        "window_end": r.get("window_end"), "status": (r.get("status") or {}).get("abbrev"),
        "net_precision": precision, "date_firm": precision in (None, "SEC", "MIN", "HR", "Second", "Minute", "Hour"),
        "provider": (r.get("launch_service_provider") or {}).get("name"),
        "rocket": ((r.get("rocket") or {}).get("configuration") or {}).get("full_name"),
        "mission": mission.get("name"), "mission_type": mission.get("type"), "orbit": orbit,
        "pad": pad.get("name"), "location": (pad.get("location") or {}).get("name"),
        "pad_lat": _f(pad.get("latitude")), "pad_lon": _f(pad.get("longitude")),
        "launch_designator": r.get("launch_designator"),
        "insertion_alt_km": alt, "drag_relevant": drag_relevant, "insertion_note": alt_note,
        "bc": 0.02 if alt and alt < 350 else 0.01,
    }


def _f(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def upcoming() -> list[dict]:
    data, _ = _get("ll2_upcoming")
    return [_norm(r) for r in data.get("results", [])]


def previous() -> list[dict]:
    data, _ = _get("ll2_previous")
    return [_norm(r) for r in data.get("results", [])]


def gp_orbit(gp: dict) -> dict:
    n = gp["MEAN_MOTION"] * 2 * math.pi / 86400
    a = (MU_KM / n**2) ** (1 / 3)
    e = gp["ECCENTRICITY"]
    # da/dt from the TLE mean-motion derivative (MEAN_MOTION_DOT is ndot/2 in rev/day^2).
    ndot = 2 * gp.get("MEAN_MOTION_DOT", 0.0)
    decay_km_day = 2 / 3 * a * ndot / gp["MEAN_MOTION"]
    return {"perigee_km": a * (1 - e) - R_EARTH_KM, "apogee_km": a * (1 + e) - R_EARTH_KM,
            "observed_decay_km_day": max(decay_km_day, 0.0)}


def recent_objects() -> list[dict]:
    """Recently launched tracked objects grouped by launch, with launch metadata from LL2."""
    gps, _ = _get("celestrak_last30")
    by_des = {l["launch_designator"]: l for l in previous() if l["launch_designator"]}
    groups: dict[str, dict] = {}
    for gp in gps if isinstance(gps, list) else []:
        des = gp["OBJECT_ID"][:8]
        g = groups.setdefault(des, {"launch_designator": des, "launch": by_des.get(des), "objects": []})
        g["objects"].append({"norad_id": gp["NORAD_CAT_ID"], "name": gp["OBJECT_NAME"], "object_id": gp["OBJECT_ID"],
                             "epoch": gp["EPOCH"], "inc_deg": gp["INCLINATION"], "bstar": gp.get("BSTAR"),
                             **{k: round(v, 3) for k, v in gp_orbit(gp).items()}})
    out = [g for g in groups.values() if g["launch"]]
    for g in out:
        g["objects"].sort(key=lambda o: o["perigee_km"])
    return sorted(out, key=lambda g: g["launch"]["net"] or "", reverse=True)
