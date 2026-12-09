"""Collision avoidance (COLA) screening from public data.

Satellites on orbit: CelesTrak SOCRATES (published 7-day close-approach list). When SOCRATES is not
usable, the object is screened here with SGP4 against the CelesTrak active-satellite catalog.
Upcoming launches have no orbit data, so only the crowding of the target altitude band is reported.
All thresholds are prototype screening values, not operational criteria.
"""
import csv
import gzip
import io
import json
import math
import os
import pathlib
import time
from datetime import datetime, timedelta, timezone

import httpx
import numpy as np
from sgp4.api import Satrec, SatrecArray

from . import maneuver

CACHE = pathlib.Path(__file__).resolve().parents[1] / "data" / "cola_cache"
OFFLINE = os.environ.get("OFFLINE", "0") == "1"
CELESTRAK = os.environ.get("CELESTRAK_BASE_URL", "https://celestrak.org")
SOCRATES_URL = CELESTRAK + "/SOCRATES/sort-minRange.csv"
ACTIVE_URL = CELESTRAK + "/NORAD/elements/gp.php?GROUP=active&FORMAT=tle"
TTL_S = 2 * 3600        # CelesTrak refuses a repeat of the same download within 2 h
RETRY_S = 15 * 60       # do not hammer an unreachable server
SCREEN_KM = 5.0         # SOCRATES reports approaches closer than 5 km; the fallback uses the same volume
SCREEN_HOURS = 72
STEP_S = 60
CO_FLYING_KM_S = 0.01   # docked or formation-flying objects (ISS modules, visiting vehicles) are not conjunctions
BAND_KM = 25.0
MU = 398600.4418
R_EARTH = 6378.137
LEVELS = ["NONE", "LOW", "MEDIUM", "HIGH"]

_last_try: dict[str, float] = {}
_error: dict[str, str] = {}
_memo: dict[str, tuple] = {}
_screen_memo: dict[tuple, list] = {}


def _meta() -> dict:
    p = CACHE / "meta.json"
    return json.loads(p.read_text()) if p.exists() else {}


def _age_s(name: str) -> float | None:
    t = _meta().get(name, {}).get("fetched_at")
    return (datetime.now(timezone.utc) - datetime.fromisoformat(t)).total_seconds() if t else None


def _download(name: str, url: str) -> bytes | None:
    age = _age_s(name)
    if OFFLINE or (age is not None and age < TTL_S) or time.time() - _last_try.get(name, 0) < RETRY_S:
        return None
    _last_try[name] = time.time()
    try:
        # CelesTrak can stall over IPv6 from some networks; bind IPv4.
        with httpx.Client(transport=httpx.HTTPTransport(local_address="0.0.0.0"), timeout=httpx.Timeout(90, connect=8),
                          headers={"User-Agent": "space-weather-and-object-impact-modeling"}) as c:
            r = c.get(url)
        r.raise_for_status()
        _error.pop(name, None)
        return r.content
    except httpx.HTTPError as e:
        _error[name] = f"{type(e).__name__}: {e}"[:160]
        return None


def _save_meta(name: str, **extra) -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    m = _meta()
    m[name] = {"fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), **extra}
    (CACHE / "meta.json").write_text(json.dumps(m, indent=1))


def reduce_socrates(text: str, ids: set[int]) -> dict:
    """Keep only the rows that involve our mission objects, so the cache stays small."""
    rows, tcas = [], []
    for r in csv.DictReader(io.StringIO(text)):
        tcas.append(r["TCA"])
        a, b = int(r["NORAD_CAT_ID_1"]), int(r["NORAD_CAT_ID_2"])
        if a in ids or b in ids:
            rows.append({"a": a, "a_name": r["OBJECT_NAME_1"], "b": b, "b_name": r["OBJECT_NAME_2"],
                         "tca": r["TCA"][:19].replace(" ", "T") + "+00:00", "range_km": float(r["TCA_RANGE"]),
                         "speed_km_s": float(r["TCA_RELATIVE_SPEED"]), "max_prob": float(r["MAX_PROB"])})
    if not tcas:
        raise ValueError("empty SOCRATES file")
    return {"ids": sorted(ids), "window_end": max(tcas)[:19].replace(" ", "T") + "+00:00", "rows": rows}


def socrates(ids: set[int]) -> dict | None:
    """Reduced SOCRATES list covering `ids`, or None when it is missing, expired or built for other objects."""
    path = CACHE / "socrates.json"
    have = json.loads(path.read_text()) if path.exists() else None
    if have and not ids <= set(have["ids"]):
        _meta_drop("socrates")
        have = None
    raw = _download("socrates", SOCRATES_URL)
    if raw:
        try:
            have = reduce_socrates(raw.decode("utf-8", "replace"), ids)
            path.write_text(json.dumps(have))
            _save_meta("socrates")
        except (ValueError, KeyError) as e:
            _error["socrates"] = f"unreadable SOCRATES file: {e}"[:160]
    if not have or datetime.fromisoformat(have["window_end"]) <= datetime.now(timezone.utc):
        return None
    return {**have, "fetched_at": _meta().get("socrates", {}).get("fetched_at")}


def _meta_drop(name: str) -> None:
    m = _meta()
    if m.pop(name, None) is not None:
        (CACHE / "meta.json").write_text(json.dumps(m, indent=1))


def parse_tles(text: str) -> list[tuple[str, str, str]]:
    lines = [l.rstrip() for l in text.splitlines() if l.strip()]
    return [(lines[i].strip(), lines[i + 1], lines[i + 2]) for i in range(0, len(lines) - 2, 3)
            if lines[i + 1].startswith("1 ") and lines[i + 2].startswith("2 ")]


def active_catalog() -> dict | None:
    """Active-satellite element sets as SGP4 records with perigee/apogee altitudes, refreshed when due."""
    raw = _download("active", ACTIVE_URL)
    if raw and len(parse_tles(raw.decode("utf-8", "replace"))) > 100:
        CACHE.mkdir(parents=True, exist_ok=True)
        (CACHE / "active.tle.gz").write_bytes(gzip.compress(raw))
        _save_meta("active")
    return cached_catalog()


def refresh_tles() -> dict:
    """Manual TLE refresh: download the active catalog if CelesTrak allows it now, then report what is in use."""
    before = _meta().get("active", {}).get("fetched_at")
    active_catalog()
    after = _meta().get("active", {}).get("fetched_at")
    age = _age_s("active")
    return {"downloaded": after != before, "fetched_at": after, "error": _error.get("active"),
            "next_allowed_s": None if age is None else max(0, round(TTL_S - age)), "offline": OFFLINE}


def cached_catalog() -> dict | None:
    """The active catalog already on disk, without contacting CelesTrak."""
    path = CACHE / "active.tle.gz"
    if not path.exists():
        return None
    key = _meta().get("active", {}).get("fetched_at")
    if _memo.get("active", (None,))[0] != key:
        tles = parse_tles(gzip.decompress(path.read_bytes()).decode("utf-8", "replace"))
        sats = [Satrec.twoline2rv(l1, l2) for _, l1, l2 in tles]
        a = (MU / (np.array([s.no_kozai for s in sats]) / 60) ** 2) ** (1 / 3)
        ecc = np.array([s.ecco for s in sats])
        epochs = [s.jdsatepoch + s.jdsatepochF for s in sats]
        _memo["active"] = (key, {"names": [n for n, _, _ in tles], "sats": sats, "ids": np.array([s.satnum for s in sats]),
                                 "perigee": a * (1 - ecc) - R_EARTH, "apogee": a * (1 + ecc) - R_EARTH,
                                 "lines": [(l1, l2) for _, l1, l2 in tles], "fetched_at": key, "median_epoch_jd": float(np.median(epochs))})
    return _memo["active"][1]


def _jd(t: datetime) -> float:
    return t.timestamp() / 86400 + 2440587.5


def screen(target: Satrec, cat: dict, start: datetime, hours: float = SCREEN_HOURS, limit_km: float = SCREEN_KM) -> list[dict]:
    """Closest approaches under `limit_km` between one object and the catalog, by SGP4 at 60 s steps
    with a straight-line refinement between steps. TLE positions are good to roughly a kilometre at
    best, so this yields miss distance only, not a collision probability."""
    a = (MU / (target.no_kozai / 60) ** 2) ** (1 / 3)
    lo, hi = a * (1 - target.ecco) - R_EARTH - limit_km - 20, a * (1 + target.ecco) - R_EARTH + limit_km + 20
    idx = np.nonzero((cat["apogee"] >= lo) & (cat["perigee"] <= hi) & (cat["ids"] != target.satnum))[0]
    if not len(idx):
        return []
    arr = SatrecArray([cat["sats"][i] for i in idx])
    jd0 = _jd(start)
    secs = np.arange(0, hours * 3600 + STEP_S, STEP_S)
    cands = []
    for c in range(0, len(secs), 240):
        s = secs[c:c + 240]
        jd, fr = np.full(len(s), math.floor(jd0)), (jd0 - math.floor(jd0)) + s / 86400
        _, rt, vt = target.sgp4_array(jd, fr)
        e, r, v = arr.sgp4(jd, fr)
        dr, dv = r - rt, v - vt
        dv2 = np.maximum((dv * dv).sum(-1), 1e-12)
        ts = -(dr * dv).sum(-1) / dv2
        dmin = np.linalg.norm(dr + dv * ts[..., None], axis=-1)
        ok = (e == 0) & (np.abs(ts) <= STEP_S / 2 + 1) & (dmin < limit_km + 2)
        for i, j in zip(*np.nonzero(ok)):
            cands.append((int(idx[i]), float(s[j] + ts[i, j])))
    out = {}
    for ci, t in cands:
        other = cat["sats"][ci]
        for _ in range(2):  # re-linearise at the estimated closest-approach time
            jd, fr = math.floor(jd0), (jd0 - math.floor(jd0)) + t / 86400
            e1, r1, v1 = target.sgp4(jd, fr)
            e2, r2, v2 = other.sgp4(jd, fr)
            dr, dv = np.subtract(r2, r1), np.subtract(v2, v1)
            t += -float(dr @ dv) / max(float(dv @ dv), 1e-12)
        dist, speed = float(np.linalg.norm(dr)), float(np.linalg.norm(dv))
        if e1 or e2 or dist >= limit_km or speed < CO_FLYING_KM_S or t < 0:
            continue
        key = (ci, round(t / 120))
        if key not in out or dist < out[key]["range_km"]:
            out[key] = {"other_id": int(other.satnum), "other": cat["names"][ci],
                        "tca": (start + timedelta(seconds=t)).isoformat(timespec="seconds"),
                        "range_km": round(dist, 3), "speed_km_s": round(speed, 2), "max_prob": None}
    return sorted(out.values(), key=lambda x: x["range_km"])


def level_for(approaches: list[dict]) -> int:
    """Prototype screening thresholds. HIGH: under 1 km and SOCRATES maximum probability of 1 in 10,000
    or more (under 1 km when no probability exists). MEDIUM: under 1 km or that probability
    (under 3 km without one). LOW: any approach under 5 km."""
    lvl = 0
    for a in approaches:
        close, p = a["range_km"] < 1.0, a["max_prob"]
        if p is None:
            l = 3 if close else 2 if a["range_km"] < 3.0 else 1
        else:
            l = 3 if close and p >= 1e-4 else 2 if close or p >= 1e-4 else 1
        lvl = max(lvl, l)
    return lvl


def _when(iso: str) -> str:
    return datetime.fromisoformat(iso).strftime("%d %b %H:%MZ")


def for_object(asset: dict, all_ids: set[int], now: datetime | None = None) -> dict:
    """Conjunction screening for one tracked object."""
    now = now or datetime.now(timezone.utc)
    nid = asset["norad_id"]
    soc = socrates(all_ids)
    if soc:
        ap, co = [], 0
        for r in soc["rows"]:
            if nid not in (r["a"], r["b"]) or datetime.fromisoformat(r["tca"]) < now:
                continue
            if r["speed_km_s"] < CO_FLYING_KM_S:
                co += 1
                continue
            mine = r["a"] == nid
            other, status = maneuver.split_name(r["b_name"] if mine else r["a_name"])
            ap.append({"other_id": r["b"] if mine else r["a"], "other": other, "other_status": status,
                       "tca": r["tca"], "range_km": r["range_km"], "speed_km_s": r["speed_km_s"], "max_prob": r["max_prob"]})
        ap.sort(key=lambda x: x["range_km"])
        end = datetime.fromisoformat(soc["window_end"])
        span = f"through {end:%d %b}"
        window_end = end
        method = f"CelesTrak SOCRATES close-approach list (downloaded {_when(soc['fetched_at'])})" if soc["fetched_at"] else "CelesTrak SOCRATES close-approach list"
        note = f"{co} docked or formation-flying object(s) ignored. " if co else ""
    elif asset.get("line1") and (cat := active_catalog()):
        key = (nid, cat["fetched_at"], now.strftime("%Y%m%d%H"))
        if key not in _screen_memo:
            _screen_memo[key] = screen(Satrec.twoline2rv(asset["line1"], asset["line2"]), cat, now)
        ap = _screen_memo[key]
        age_d = _jd(now) - cat["median_epoch_jd"]
        span = f"in the next {SCREEN_HOURS} hours"
        window_end = now + timedelta(hours=SCREEN_HOURS)
        method = (f"Own SGP4 screening against {len(cat['sats']):,} active satellites (CelesTrak elements about {age_d:.0f} day(s) old); "
                  "SOCRATES was not available")
        note = "Debris and rocket bodies are not in this catalog. Miss distance only; no collision probability. "
    else:
        return {"level": None, "label": "NOT ASSESSED", "summary": "Other objects: not assessed. No conjunction data is available right now.",
                "method": "No SOCRATES list or satellite catalog available", "approaches": [], "count": 0, "span": None}
    me = maneuver.own(asset)
    ap = [{**x, "level": LEVELS[level_for([x])],
           "maneuver": maneuver.recommend(me, maneuver.other(x["other"], x.get("other_status"), in_active_catalog="other_status" not in x))}
          for x in ap]
    lvl = level_for(ap)
    if not ap:
        text = f"No object is predicted to pass within {SCREEN_KM:.0f} km {span}."
    else:
        c = ap[0]
        prob = f", worst-case collision chance about 1 in {round(1 / c['max_prob']):,}" if c["max_prob"] else ""
        more = f" {len(ap) - 1} other approach(es) within {SCREEN_KM:.0f} km {span}." if len(ap) > 1 else ""
        text = (f"{c['other']} is predicted to pass {c['range_km']:.1f} km away on {_when(c['tca'])} "
                f"at {c['speed_km_s']:.0f} km/s{prob}.{more}")
    return {"level": lvl, "label": LEVELS[lvl], "summary": text, "method": method, "note": note + "Screening from public elements; confirm with official conjunction messages before acting.",
            "approaches": ap, "count": len(ap), "span": span,
            "window_start": now.isoformat(timespec="seconds"), "window_end": window_end.isoformat(timespec="seconds")}


def for_launch(alt_km: float | None) -> dict:
    """Before launch there is no orbit to screen, so report how crowded the target altitude is."""
    cat = active_catalog()
    if not alt_km or cat is None:
        why = "No satellite catalog is available right now." if alt_km else "The target altitude is not known for this orbit."
        return {"level": None, "label": "NOT ASSESSED", "summary": f"Other objects: not assessed. {why}",
                "method": "Altitude-band count from the CelesTrak active catalog", "approaches": [], "count": None, "span": None}
    n = int(((cat["perigee"] - BAND_KM <= alt_km) & (cat["apogee"] + BAND_KM >= alt_km)).sum())
    lvl = 2 if n >= 2000 else 1 if n >= 50 else 0  # capped at MEDIUM: crowding is not a predicted intersect
    crowd = ["lightly used", "moderately crowded", "heavily crowded"][lvl]
    return {"level": lvl, "label": LEVELS[lvl], "count": n, "approaches": [], "span": None,
            "summary": (f"No specific intersect can be predicted before launch because the payload has no orbit data yet. "
                        f"The planned {alt_km:.0f} km altitude is {crowd}: {n:,} active satellites cross within {BAND_KM:.0f} km of it."),
            "method": f"Count of active satellites crossing {alt_km:.0f} km +/- {BAND_KM:.0f} km (CelesTrak active catalog)",
            "note": "Debris and rocket bodies are not counted. The launch provider's own collision-avoidance screening sets the actual launch window."}


def source_health() -> list[dict]:
    m = _meta()
    out = []
    for name, url, label in (("socrates", SOCRATES_URL, "CelesTrak SOCRATES close approaches (7 days)"),
                             ("active", ACTIVE_URL, "CelesTrak active satellites (elements for own screening)")):
        age = _age_s(name)
        status = "unavailable" if age is None else "live" if age < TTL_S else "cache (stale)"
        out.append({"id": f"cola_{name}", "label": label, "url": url, "status": status,
                    "fetched_at": m.get(name, {}).get("fetched_at"), "error": _error.get(name)})
    return out


def best_tle(asset: dict) -> tuple[str, str] | None:
    """Element set for a tracked asset: the one assets.catalog() picked (the newer of bundled and active catalog)."""
    return (asset["line1"], asset["line2"]) if asset.get("line1") else tle_for(asset["norad_id"])


def tle_for(norad_id: int) -> tuple[str, str] | None:
    """Element set for any object in the active catalog on disk (debris and rocket bodies are not in it)."""
    cat = cached_catalog()
    if cat is None:
        return None
    hit = np.nonzero(cat["ids"] == norad_id)[0]
    return cat["lines"][int(hit[0])] if len(hit) else None


def locate(tle: tuple[str, str], iso: str) -> dict | None:
    """Sub-satellite point and altitude at a time, for plotting where an approach happens."""
    t = datetime.fromisoformat(iso)
    jd = _jd(t)
    e, r, _ = Satrec.twoline2rv(*tle).sgp4(jd, 0.0)
    if e:
        return None
    x, y, z = r
    d = jd - 2451545.0
    gmst = np.radians((280.46061837 + 360.98564736629 * d) % 360)
    lon = (np.degrees(np.arctan2(y, x) - gmst) + 180) % 360 - 180
    rad = float(np.linalg.norm(r))
    return {"lat": round(float(np.degrees(np.arcsin(z / rad))), 3), "lon": round(float(lon), 3), "alt_km": round(rad - R_EARTH, 1)}
