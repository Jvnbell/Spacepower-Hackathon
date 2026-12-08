"""Constellation-level collision risk: close approaches between whole satellite constellations.

Source: our own SGP4 screening of the CelesTrak active-satellite catalog (every LEO payload
against every other) for the next 24 h. Approaches inside one constellation are counted
separately, because each operator coordinates its own satellites; the rating is driven by
approaches between different operators, where coordination needs both companies."""
from __future__ import annotations

import math
import os
import threading
import time
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timedelta, timezone
from multiprocessing import get_context

import numpy as np
from sgp4.api import SatrecArray

from . import cola

# (id, display name, operator, catalog name prefixes)
REGISTRY = [
    ("starlink", "Starlink", "SpaceX", ("STARLINK",)),
    ("kuiper", "Amazon Leo (Kuiper)", "Amazon", ("KUIPER", "AMAZON LEO")),
    ("oneweb", "OneWeb", "Eutelsat OneWeb", ("ONEWEB",)),
    ("qianfan", "Qianfan (Thousand Sails)", "Shanghai Spacesail", ("QIANFAN",)),
    ("guowang", "Guowang", "China SatNet", ("HULIANWANG",)),
    ("iridium", "Iridium", "Iridium", ("IRIDIUM",)),
    ("globalstar", "Globalstar", "Globalstar", ("GLOBALSTAR",)),
    ("planet", "Planet (Flock, SkySat)", "Planet Labs", ("FLOCK", "SKYSAT")),
    ("spire", "Spire (Lemur)", "Spire Global", ("LEMUR",)),
    ("iceye", "ICEYE", "ICEYE", ("ICEYE",)),
    ("hawkeye", "HawkEye 360", "HawkEye 360", ("HAWK",)),
]
OTHER = len(REGISTRY)  # every other active payload
OTHER_NAME = "Other satellites"

HORIZON_H = 24
STEP_S = 10.0
LIMIT_KM = cola.SCREEN_KM
CLOSE_KM = 1.0
MAX_LEO_KM = 2100
# Planning defaults for a pair of constellations run by different operators, per day of window:
HIGH_CLOSE_PER_DAY = 20     # approaches under 1 km
MEDIUM_CLOSE_PER_DAY = 5
MEDIUM_ANY_PER_DAY = 50     # approaches under 5 km

_lock = threading.Lock()
_result: dict | None = None
_running = False
_error: str | None = None


def group_of(name: str) -> int:
    n = name.strip().upper()
    for k, (_, _, _, prefixes) in enumerate(REGISTRY):
        if n.startswith(prefixes):
            return k
    return OTHER


def _screen_chunk(jd0: float, s0: float, s1: float) -> np.ndarray:
    """Pairs closer than LIMIT_KM between s0 and s1 seconds after jd0: rows of (i, j, t_s, range_km, speed_km_s).
    Each step hashes positions into cells on 8 half-shifted grids, so every pair within half a cell shares a cell
    on at least one grid; candidates are then refined with straight-line relative motion within +-STEP_S/2."""
    cat = cola.cached_catalog()
    leo = np.nonzero(cat["perigee"] < MAX_LEO_KM)[0]
    arr = SatrecArray([cat["sats"][i] for i in leo])
    reach = LIMIT_KM + 16.0 * STEP_S / 2  # farthest apart two objects can be at a step yet pass within LIMIT_KM
    cell = 2 * reach
    shifts = [np.array([(k >> b) & 1 for b in range(3)]) * reach for k in range(8)]
    secs = np.arange(s0, s1, STEP_S)
    out = []
    for c in range(0, len(secs), 60):
        s = secs[c:c + 60]
        jd, fr = np.full(len(s), math.floor(jd0)), (jd0 - math.floor(jd0)) + s / 86400
        e, r, v = arr.sgp4(jd, fr)
        for j in range(len(s)):
            idx = np.nonzero(e[:, j] == 0)[0]
            p, vel = r[idx, j], v[idx, j]
            found = []
            for off in shifts:
                g = np.floor((p + off) / cell).astype(np.int64) + 1024
                key = (g[:, 0] * 2048 + g[:, 1]) * 2048 + g[:, 2]
                o = np.argsort(key, kind="stable")
                ks = key[o]
                for d in range(1, 16):
                    m = ks[:-d] == ks[d:]
                    if not m.any():
                        break
                    a, b = o[:-d][m], o[d:][m]
                    found.append(np.stack([np.minimum(a, b), np.maximum(a, b)], 1))
            if not found:
                continue
            pr = np.unique(np.concatenate(found), axis=0)
            dr, dv = p[pr[:, 1]] - p[pr[:, 0]], vel[pr[:, 1]] - vel[pr[:, 0]]
            dv2 = np.maximum((dv * dv).sum(-1), 1e-12)
            ts = -(dr * dv).sum(-1) / dv2
            dmin = np.linalg.norm(dr + dv * ts[:, None], axis=-1)
            ok = (np.abs(ts) <= STEP_S / 2) & (dmin < LIMIT_KM) & (dv2 >= cola.CO_FLYING_KM_S ** 2)
            if ok.any():
                q = pr[ok]
                out.append(np.column_stack([leo[idx[q[:, 0]]], leo[idx[q[:, 1]]], s[j] + ts[ok], dmin[ok], np.sqrt(dv2[ok])]))
    return np.concatenate(out) if out else np.zeros((0, 5))


def screen(start: datetime, hours: float = HORIZON_H, workers: int | None = None) -> np.ndarray:
    jd0 = cola._jd(start)
    n = workers or max(1, min(8, os.cpu_count() or 1))
    edges = np.linspace(0, hours * 3600, n + 1)
    if n == 1:
        rows = _screen_chunk(jd0, 0, hours * 3600)
    else:
        with ProcessPoolExecutor(n, mp_context=get_context("spawn")) as ex:
            rows = np.concatenate(list(ex.map(_screen_chunk, [jd0] * n, edges[:-1], edges[1:])))
    if not len(rows):
        return rows
    # one row per encounter: the same pair seen again within 60 s is the same pass
    rows = rows[np.lexsort((rows[:, 2], rows[:, 1], rows[:, 0]))]
    same = (rows[1:, 0] == rows[:-1, 0]) & (rows[1:, 1] == rows[:-1, 1]) & (rows[1:, 2] - rows[:-1, 2] < 60)
    return rows[np.concatenate([[True], ~same])]


def _build(cat: dict, start: datetime, rows: np.ndarray, hours: float) -> dict:
    groups = np.array([group_of(n) for n in cat["names"]])
    ga, gb = groups[rows[:, 0].astype(int)], groups[rows[:, 1].astype(int)]
    keep = (ga != OTHER) | (gb != OTHER)
    year = datetime.now(timezone.utc).year % 100
    launched = np.array([l1[9:11] == f"{year:02d}" for l1, _ in cat["lines"]])
    return {"start": start, "hours": hours, "catalog_fetched_at": cat.get("fetched_at"),
            "rows": rows[keep], "ga": ga[keep], "gb": gb[keep], "names": cat["names"], "ids": cat["ids"],
            "members": [int((groups == k).sum()) for k in range(len(REGISTRY))],
            "launched_this_year": [int(((groups == k) & launched).sum()) for k in range(len(REGISTRY))]}


def refresh() -> None:
    """(Re)screen when there is no result, the catalog changed, or the result is more than 2 h old."""
    global _result, _running, _error
    cat = cola.cached_catalog()
    if cat is None:
        return
    with _lock:
        if _running:
            return
        r = _result
        if r and r["catalog_fetched_at"] == cat.get("fetched_at") and datetime.now(timezone.utc) - r["start"] < timedelta(hours=2):
            return
        _running = True
    try:
        start = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
        t = time.time()
        rows = screen(start)
        _result = {**_build(cat, start, rows, HORIZON_H), "seconds": round(time.time() - t)}
        _error = None
    except Exception as e:  # noqa: BLE001 - report on the tab instead of failing the API
        _error = f"{type(e).__name__}: {e}"[:200]
    finally:
        _running = False


def refresh_async() -> None:
    if not _running:
        threading.Thread(target=refresh, name="constellation-screen", daemon=True).start()


def pair_level(n_any: int, n_close: int, days: float) -> int:
    if n_close / days >= HIGH_CLOSE_PER_DAY:
        return 3
    if n_close / days >= MEDIUM_CLOSE_PER_DAY or n_any / days >= MEDIUM_ANY_PER_DAY:
        return 2
    return 1 if n_any else 0


def _name(k: int) -> str:
    return REGISTRY[k][1] if k < OTHER else OTHER_NAME


def summarize(r: dict, start_h: float = 0, end_h: float | None = None) -> list[dict]:
    end_h = r["hours"] if end_h is None else end_h
    days = max(end_h - start_h, 1) / 24
    rows, ga, gb = r["rows"], r["ga"], r["gb"]
    t_h = rows[:, 2] / 3600
    w = (t_h >= start_h) & (t_h < end_h)
    close = rows[:, 3] < CLOSE_KM
    hour = np.minimum(t_h.astype(int), int(r["hours"]) - 1)
    out = []
    for k, (cid, name, operator, _) in enumerate(REGISTRY):
        if not r["members"][k]:
            continue
        mine_a, mine_b = ga == k, gb == k
        intra = mine_a & mine_b
        cross = (mine_a | mine_b) & ~intra
        other = np.where(mine_a, gb, ga)
        counterparts = []
        for o in sorted(set(other[cross & w].tolist())):
            sel = cross & w & (other == o)
            mem = np.where(mine_a, rows[:, 0], rows[:, 1])[sel]
            them = np.where(mine_a, rows[:, 1], rows[:, 0])[sel]
            n_any, n_close = int(sel.sum()), int((sel & close).sum())
            lvl = pair_level(n_any, n_close, days)
            counterparts.append({"id": REGISTRY[o][0] if o < OTHER else "other", "name": _name(o),
                                 "operator": REGISTRY[o][2] if o < OTHER else "various",
                                 "approaches": n_any, "close": n_close, "close_per_day": round(n_close / days, 1),
                                 "members_affected": int(len(np.unique(mem))), "their_affected": int(len(np.unique(them))),
                                 "closest_km": round(float(rows[sel, 3].min()), 3), "level": lvl, "label": cola.LEVELS[lvl]})
        counterparts.sort(key=lambda c: (-c["level"], -c["close"], -c["approaches"]))
        named = [c for c in counterparts if c["id"] != "other"]
        lvl = max([c["level"] for c in named], default=0)
        sel = cross & w
        affected = int(len(np.unique(np.where(mine_a, rows[:, 0], rows[:, 1])[sel])))
        top = named[0] if named and named[0]["level"] >= 2 else None
        if top:
            summary = (f"{top['close']} approaches under 1 km ({top['close_per_day']}/day) and {top['approaches']} under 5 km between "
                       f"{name} and {top['name']} satellites in this window, involving {top['members_affected']} {name} and "
                       f"{top['their_affected']} {top['name']} satellites.")
        elif sel.any():
            summary = f"{int(sel.sum())} approaches under 5 km with other operators' satellites in this window; no constellation pair reaches the MEDIUM rate."
        else:
            summary = "No approaches under 5 km with other operators' satellites in this window."
        if lvl == 3:
            action = (f"Programmatic intervention: convene {operator} and {top['operator']} to share predicted orbits and maneuver plans, "
                      f"agree who maneuvers in each type of encounter, and review how their orbit shells and orbit-raising paths overlap.")
        elif lvl == 2:
            action = f"Monitor the trend; ask {operator} and {top['operator']} to confirm they are exchanging maneuver plans."
        else:
            action = "No action beyond routine screening."
        hourly = np.zeros((int(r["hours"]), 2), int)
        np.add.at(hourly[:, 0], hour[cross], 1)
        np.add.at(hourly[:, 1], hour[cross & close], 1)
        closest = []
        for i in np.nonzero(sel)[0][np.argsort(rows[sel, 3])][:10]:
            a, b = (0, 1) if mine_a[i] else (1, 0)
            closest.append({"member": r["names"][int(rows[i, a])], "member_id": int(r["ids"][int(rows[i, a])]),
                            "other": r["names"][int(rows[i, b])], "other_id": int(r["ids"][int(rows[i, b])]),
                            "other_group": _name(int(other[i])),
                            "tca": (r["start"] + timedelta(seconds=float(rows[i, 2]))).isoformat(timespec="seconds"),
                            "range_km": round(float(rows[i, 3]), 3), "speed_km_s": round(float(rows[i, 4]), 2)})
        out.append({"id": cid, "name": name, "operator": operator, "members": r["members"][k],
                    "launched_this_year": r["launched_this_year"][k], "level": lvl, "label": cola.LEVELS[lvl],
                    "intervention": lvl == 3, "summary": summary, "action": action, "members_affected": affected,
                    "intra": {"approaches": int((intra & w).sum()), "close": int((intra & w & close).sum())},
                    "counterparts": counterparts, "hourly": hourly.tolist(), "closest": closest})
    out.sort(key=lambda c: (-c["level"], -sum(x["close"] for x in c["counterparts"] if x["id"] != "other")))
    return out


def board(start_h: float = 0, end_h: float | None = None) -> dict:
    r = _result
    if r is None:
        refresh_async()
        return {"status": "error" if _error else "computing", "error": _error,
                "message": "Screening every LEO satellite against every other for the next 24 h (about a minute)."}
    if r["catalog_fetched_at"] != (cola.cached_catalog() or {}).get("fetched_at") or datetime.now(timezone.utc) - r["start"] >= timedelta(hours=2):
        refresh_async()
    return {"status": "ready", "generated_at": r["start"].isoformat(timespec="seconds"), "horizon_h": r["hours"],
            "catalog_fetched_at": r["catalog_fetched_at"], "seconds": r.get("seconds"), "updating": _running,
            "method": (f"Own SGP4 screening of every LEO satellite in the CelesTrak active catalog against every other, "
                       f"{int(STEP_S)} s steps, next {r['hours']} h. Miss distance only (no collision probability); "
                       f"debris and rocket bodies are not in the catalog."),
            "thresholds": {"high_close_per_day": HIGH_CLOSE_PER_DAY, "medium_close_per_day": MEDIUM_CLOSE_PER_DAY,
                           "medium_any_per_day": MEDIUM_ANY_PER_DAY, "close_km": CLOSE_KM, "limit_km": LIMIT_KM},
            "constellations": summarize(r, start_h, end_h)}
