"""NOAA SWPC live feeds with an on-disk cache so the tool keeps working offline."""
import json
import os
import re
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
    "outlook27": "/text/27-day-outlook.txt",
    "alerts": "/products/alerts.json",
    "dst": "/products/kyoto-dst.json",
    "glotec_index": "/products/glotec/geojson_2d_urt.json",
}
L1_DELAY_M_PER_TECU = 0.162  # 40.3e16 / f^2 at GPS L1 (1575.42 MHz)
FEED_LABELS = {
    "kp": "Observed planetary Kp", "kp_forecast": "3-day Kp forecast (3-hourly)", "xray": "GOES X-ray flux",
    "protons": "GOES integral protons", "electrons": "GOES integral electrons", "f107": "F10.7 radio flux",
    "wind": "Solar wind plasma (RTSW)", "mag": "Solar wind magnetic field (RTSW)", "scales": "NOAA G/S/R scales + 3-day probabilities",
    "outlook27": "27-day outlook (daily Ap / max Kp / F10.7)", "alerts": "NOAA alerts, watches and warnings",
    "dst": "Kyoto Dst index (quicklook, via NOAA)", "glotec_index": "NOAA GloTEC total electron content",
}
TEXT_FEEDS = {"outlook27"}

_mem: dict[str, tuple[float, object, str]] = {}
_status: dict[str, dict] = {}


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
            data = r.text if name in TEXT_FEEDS else r.json()
            CACHE.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(data))
            _mem[name] = (now, data, "live")
            _status[name] = {"status": "live", "fetched_at": now, "error": None}
            return data, "live"
        except (httpx.HTTPError, ValueError) as e:
            _status[name] = {"status": "cache", "fetched_at": None, "error": f"{type(e).__name__}: {e}"[:160]}
    data = json.loads(path.read_text()) if path.exists() else None
    prov = "cache" if data else "unavailable"
    if data is None:
        data = "" if name in TEXT_FEEDS else []
    _status[name] = {**_status.get(name, {"error": None}), "status": prov,
                     "fetched_at": path.stat().st_mtime if path.exists() else None}
    _mem[name] = (now, data, prov)
    return data, prov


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

    missing = [FEED_LABELS[n] for n in ("kp", "xray", "protons", "electrons", "f107", "wind", "mag", "dst") if not feed(n)[0]]
    if tec() is None:
        missing.append(FEED_LABELS["glotec_index"])
    last = kp_rows[-1] if kp_rows else {"time_tag": datetime.now(timezone.utc).isoformat(), "Kp": 2.0}
    aps = [r.get("a_running") or kp_to_ap(r["Kp"]) for r in kp_rows[-3:]] or [kp_to_ap(last["Kp"])]
    x = _latest(xray, "0.1-0.8nm")
    p = _latest(protons, ">=10 MeV")
    e = _latest(electrons, ">=2 MeV")
    fluxes = [r["flux"] for r in f107_rows if r.get("flux")]
    w = next((r for r in reversed(wind) if r.get("active") and r.get("proton_speed")), None)
    m = next((r for r in reversed(mag) if r.get("active") and r.get("bz_gsm") is not None), None)
    d = dst()
    t = tec()
    return {
        "dst": d["dst"] if d else None, "dst_min_24h": d["min_24h"] if d else None, "dst_time": d["time"] if d else None,
        "tec": t,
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
        "missing": missing,
        "assumed": [k for k, ok in (("Kp 2.0 (no Kp data)", bool(kp_rows)), ("F10.7 120 sfu (no flux data)", bool(fluxes))) if not ok],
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


def _latest_time(name: str, data) -> str | None:
    if name == "outlook27" and isinstance(data, str):
        m = re.search(r":Issued:\s+(\d{4}) (\w{3}) (\d{2}) (\d{2})(\d{2})", data)
        return datetime.strptime(" ".join(m.groups()), "%Y %b %d %H %M").replace(tzinfo=timezone.utc).isoformat() if m else None
    if name == "scales" and isinstance(data, dict) and "0" in data:
        d = data["0"]
        return f"{d['DateStamp']}T{d['TimeStamp']}Z"
    if isinstance(data, list) and data and isinstance(data[-1], dict):
        times = [r.get("time_tag") or r.get("issue_datetime") for r in data if isinstance(r, dict)]
        times = [t for t in times if t]
        return max(times) if times else None
    return None


def source_health() -> list[dict]:
    out = []
    for name in FEEDS:
        data, prov = feed(name)
        st = _status.get(name, {})
        fetched = st.get("fetched_at")
        out.append({
            "id": name, "label": FEED_LABELS[name], "url": SWPC + FEEDS[name], "status": prov,
            "fetched_at": datetime.fromtimestamp(fetched, timezone.utc).isoformat() if fetched else None,
            "observed": _latest_time(name, data), "error": st.get("error") if prov != "live" else None,
        })
    return out


def parse_outlook27(text: str) -> list[dict]:
    rows = []
    for line in (text or "").splitlines():
        m = re.match(r"^(\d{4})\s+([A-Za-z]{3})\s+(\d{1,2})\s+(\d+)\s+(\d+)\s+([\d.]+)", line)
        if not m:
            continue
        try:
            date = datetime.strptime(f"{m[1]} {m[2]} {m[3]}", "%Y %b %d").date().isoformat()
        except ValueError:
            continue
        rows.append({"date": date, "f107": float(m[4]), "ap": float(m[5]), "kp": float(m[6])})
    return rows


def outlook27() -> list[dict]:
    return parse_outlook27(feed("outlook27")[0])


_VALID_TO = re.compile(r"Valid To:\s*(\d{4} \w{3} \d{2} \d{4}) UTC")


def alerts(now: datetime | None = None) -> list[dict]:
    """Recent (24 h) messages plus warnings whose explicit Valid To is still in the future."""
    now = now or datetime.now(timezone.utc)
    rows, _ = feed("alerts")
    out = []
    for a in rows if isinstance(rows, list) else []:
        try:
            issued = _parse_time(a["issue_datetime"].replace(" ", "T"))
        except (KeyError, ValueError, AttributeError):
            continue
        msg = str(a.get("message", ""))
        m = _VALID_TO.search(msg)
        if m:
            active = datetime.strptime(m[1], "%Y %b %d %H%M").replace(tzinfo=timezone.utc) >= now
        else:
            active = (now - issued).total_seconds() <= 86400
        if not active:
            continue
        head = next((ln.strip() for ln in msg.splitlines() if re.match(r"^(ALERT|WARNING|WATCH|SUMMARY|CANCEL|EXTENDED|CONTINUED)", ln.strip())), msg.splitlines()[0] if msg else "")
        out.append({"id": f"{a.get('product_id')}-{a['issue_datetime']}", "product_id": a.get("product_id"),
                    "issued": issued.isoformat(), "headline": head, "message": msg})
    return sorted(out, key=lambda x: x["issued"], reverse=True)


def dst() -> dict | None:
    """Latest hourly Dst and the 24 h minimum (storm main phase shows as a large negative value)."""
    rows = [r for r in feed("dst")[0] if isinstance(r, dict) and r.get("dst") is not None]
    if not rows:
        return None
    return {"time": _parse_time(rows[-1]["time_tag"]).isoformat(), "dst": float(rows[-1]["dst"]),
            "min_24h": float(min(r["dst"] for r in rows[-24:]))}


def summarize_tec(geo: dict) -> dict | None:
    pts = [(f["geometry"]["coordinates"], f["properties"]) for f in geo.get("features", [])
           if f["properties"].get("tec") is not None and f["properties"].get("quality_flag", 0) == 0]
    if not pts:
        return None
    (lon, lat), top = max(pts, key=lambda p: p[1]["tec"])
    vals = sorted(p["tec"] for _, p in pts)
    return {"time": geo.get("time_tag"), "max_tecu": round(top["tec"], 1), "max_lat": lat, "max_lon": lon,
            "median_tecu": round(vals[len(vals) // 2], 1), "n_cells": len(pts),
            "l1_delay_m": round(top["tec"] * L1_DELAY_M_PER_TECU, 1)}


def tec() -> dict | None:
    """Summary of the latest GloTEC map. The full grid is 2.5 MB, so only the summary is cached."""
    now = time.time()
    if "tec" in _mem and now - _mem["tec"][0] < TTL_S:
        return _mem["tec"][1]
    path = CACHE / "tec.json"
    out = None
    index = feed("glotec_index")[0]
    prov = _status.get("glotec_index", {}).get("status")
    if prov == "live" and index:
        try:
            r = httpx.get(SWPC + index[-1]["url"], timeout=20)
            r.raise_for_status()
            out = summarize_tec(r.json())
            if out:
                path.write_text(json.dumps(out))
        except (httpx.HTTPError, ValueError, KeyError) as e:
            _status["glotec_index"] = {"status": "cache", "fetched_at": None, "error": f"{type(e).__name__}: {e}"[:160]}
    if out is None and path.exists():
        out = json.loads(path.read_text())
        _status["glotec_index"] = {**_status.get("glotec_index", {"error": None}), "status": "cache", "fetched_at": path.stat().st_mtime}
    if out is None:
        _status["glotec_index"] = {**_status.get("glotec_index", {"error": None}), "status": "unavailable", "fetched_at": None}
    _mem["tec"] = (now, out, "live")
    return out
