"""One combined risk rating per mission: other objects (COLA) and space weather, in plain language."""
import time
from datetime import datetime, timedelta, timezone

from . import coa, cola, launches, sources
from .assets import catalog
from .impacts import ELECTRON_ALERT_PFU, assess
from .scales import kp_to_ap

LEVELS = cola.LEVELS
SEV_TO_LEVEL = [0, 1, 2, 3, 3]  # NOMINAL, WATCH, ELEVATED, HIGH, SEVERE -> NONE, LOW, MEDIUM, HIGH
PLAIN = {
    "orbit": "extra atmospheric drag is pulling the satellite off its predicted track",
    "pnt": "GPS signals may be less accurate for users",
    "satcom": "satellite links may fade and the spacecraft can build up electrical charge",
    "sensors": "radiation may add noise or upsets to onboard sensors",
    "human": "crew radiation exposure is raised",
}


def _part(level: int | None, summary: str, **extra) -> dict:
    return {"level": level, "label": LEVELS[level] if level is not None else "NOT ASSESSED", "summary": summary, **extra}


def _asset_weather(a: dict, nid: int) -> tuple[int, list[dict], dict | None]:
    state = next(s for s in a["assets"] if s["norad_id"] == nid)
    lines = [m for m in a["missions"] if nid in m["assets"] and m["severity"] >= 1]
    return SEV_TO_LEVEL[state["severity"]], lines, state.get("drag")


def weather_for_asset(nid: int, now_a: dict, peak_a: dict | None, peak_time: str | None) -> dict:
    lvl, lines, drag = _asset_weather(now_a, nid)
    when = "now"
    if peak_a:
        p_lvl, p_lines, p_drag = _asset_weather(peak_a, nid)
        if p_lvl > lvl:
            lvl, lines, drag, when = p_lvl, p_lines, p_drag, f"around {datetime.fromisoformat(peak_time.replace('Z', '+00:00')):%d %b %H:%MZ} (NOAA forecast)"
    env = (peak_a if when != "now" else now_a)["env"]
    scales = (peak_a if when != "now" else now_a)["scales"]
    cond = f"Kp {env['kp']:.1f}" + "".join(f", NOAA {k}{v}" for k, v in scales.items() if v)
    if env.get("electron_pfu") is not None and env["electron_pfu"] >= ELECTRON_ALERT_PFU:
        cond += ", high-energy electrons elevated"
    if lvl == 0:
        gaps = [k for k, v in now_a["scales"].items() if v is None]
        text = f"Space weather is quiet for this satellite now and in the 3-day forecast ({cond})."
        if gaps:
            text += f" Not checked: {', '.join(gaps)} scale (no data)."
    else:
        effects = [PLAIN[m["id"]] for m in lines if m["id"] in PLAIN]
        if drag and any(m["id"] == "orbit" for m in lines):
            effects[[m["id"] for m in lines if m["id"] in PLAIN].index("orbit")] += f" (about {drag['track_error_24h_km']:.0f} km of drift per day)"
        text = f"Space weather {'affects' if when == 'now' else 'is forecast to affect'} this satellite {when}: {'; '.join(effects) or 'effects are possible'} ({cond})."
    return _part(lvl, text, when=when, kp=env["kp"], lines=[{"id": m["id"], "mission": m["mission"], "level": m["level"], "impact": m["impact"], "action": m["action"]} for m in lines],
                 method="NOAA SWPC observations and 3-day forecast, NOAA scales, NRLMSIS 2.1 drag model")


def weather_for_launch(l: dict, series: list[dict], env: dict, now: datetime) -> dict:
    start = l["window_start"] or l["net"]
    method = "NOAA Kp forecast and 27-day outlook, NRLMSIS 2.1 drag model over the first 72 h on orbit"
    if not l["drag_relevant"] or not l["insertion_alt_km"]:
        return _part(None, f"Space weather: not assessed. A {l['orbit']} launch does not stay at low altitude, so the drag check does not apply.", method=method)
    if not start or coa._dt(start) < now - timedelta(hours=6):
        return _part(None, "Space weather: not assessed. The launch time has passed or is not published.", method=method)
    ev = coa.evaluate(l["insertion_alt_km"], l["bc"], coa._dt(start), coa.DEFAULT_EXPOSURE_H, series, env["f107"], env["f107a"])
    if ev is None:
        return _part(None, "Space weather: not assessed yet. The launch is beyond the 27-day forecast.", method=method)
    lvl = SEV_TO_LEVEL[ev["severity"]]
    soft = " This uses the lower-confidence 27-day outlook." if "outlook" in ev["kinds"] else ""
    if lvl == 0:
        text = f"The forecast is quiet for the first 72 hours on orbit (peak Kp {ev['kp_max']:.1f}).{soft}"
    else:
        text = (f"A geomagnetic disturbance (peak Kp {ev['kp_max']:.1f}) is forecast during the first 72 hours on orbit. At the planned "
                f"{ev['alt_km']:.0f} km the air would be {(ev['density_ratio'] - 1) * 100:.0f}% denser than on a quiet day, "
                f"about {ev['track_error_24h_km']:.0f} km of unplanned drift per day.{soft}")
    return _part(lvl, text, method=method, eval=ev, kp=ev["kp_max"])


def combine(kind: str, name: str, objects: dict, weather: dict) -> dict:
    known = [p["level"] for p in (objects, weather) if p["level"] is not None]
    lvl = max(known) if known else None
    label = LEVELS[lvl] if lvl is not None else "NOT ASSESSED"
    missing = [n for n, p in (("other objects", objects), ("space weather", weather)) if p["level"] is None]
    if lvl is None:
        why = "Combined risk could not be assessed: neither check has data."
    elif lvl == 0:
        why = "Combined risk is NONE: neither check found a concern."
    else:
        drivers = [n for n, p in (("other objects", objects), ("space weather", weather)) if p["level"] == lvl]
        why = f"Combined risk is {label} because that is the higher of the two checks, set by {' and '.join(drivers)}."
    if missing and lvl is not None:
        why += f" It covers only part of the picture: {' and '.join(missing)} could not be assessed."
    if (objects["level"] or 0) >= 1 and (weather["level"] or 0) >= 2 and kind == "satellite":
        why += " Storm-time drag also makes the close-approach prediction less reliable, so re-check it."
    action = ("No action needed." if lvl == 0 else
              "Assess the missing check before relying on this rating." if lvl is None else
              " ".join(filter(None, [
                  ("Confirm the close approach with the owner/operator and official conjunction messages; prepare an avoidance maneuver decision." if kind == "satellite" else
                   "Confirm the launch window with the provider's collision-avoidance screening.") if (objects["level"] or 0) >= 2 else "",
                  ("Follow the mission-line actions under Details." if kind == "satellite" else
                   "Open Launch COAs for slip, raise-altitude and mitigation options.") if (weather["level"] or 0) >= 2 else "",
              ])) or "Monitor; no action needed yet.")
    return {"level": lvl, "label": label, "why": why, "action": action}


def _assumed_inc(l: dict) -> float:
    """Illustrative inclination for the globe only; Launch Library does not publish it."""
    lat = abs(l["pad_lat"] or 0.0)
    return {"SSO": 97.5, "PO": 90.0}.get(l["orbit"], max(lat, 28.5) if l["orbit"] != "ISS" else 51.6)


_board: tuple[float, dict] | None = None


def _other_tle(norad_id: int) -> dict:
    tle = cola.tle_for(norad_id)
    return {"other_line1": tle[0], "other_line2": tle[1]} if tle else {}


def invalidate() -> None:
    global _board
    _board = None


def board() -> dict:
    global _board
    if _board is None or time.time() - _board[0] > 120:
        _board = (time.time(), _build())
    return _board[1]


def _build() -> dict:
    now = datetime.now(timezone.utc)
    env = sources.live_env()
    assets = list(catalog())
    now_a = assess(env, assets)
    out = sources.outlook(env["time"])
    peak_a = None
    if out["peak_kp"] is not None:
        peak_a = assess({**env, "time": out["peak_time"], "kp": out["peak_kp"], "ap": kp_to_ap(out["peak_kp"]),
                         "source": "NOAA SWPC Kp forecast"}, assets)
    ids = {a["norad_id"] for a in assets}
    missions = []
    for a in assets:
        objects = cola.for_object(a, ids, now)
        weather = weather_for_asset(a["norad_id"], now_a, peak_a, out["peak_time"])
        tle = cola.best_tle(a)
        if tle:
            objects = {**objects, "approaches": [{**x, **(cola.locate(tle, x["tca"]) or {}), **_other_tle(x["other_id"])}
                                                 for x in objects["approaches"]]}
        missions.append({"id": f"sat:{a['norad_id']}", "kind": "satellite", "name": a["name"],
                         "subtitle": f"{a['mission']} · {a['regime']} · {a['alt_km']:.0f} km",
                         "track": {"line1": tle[0], "line2": tle[1]} if tle else None,
                         "objects": objects, "weather": weather, **combine("satellite", a["name"], objects, weather)})
    series = coa.forecast_series()
    for l in launches.upcoming():
        start = l["window_start"] or l["net"]
        if start and coa._dt(start) < now - timedelta(hours=6):
            continue
        objects = cola.for_launch(l["insertion_alt_km"] if l["drag_relevant"] else None)
        weather = weather_for_launch(l, series, env, now)
        missions.append({"id": f"launch:{l['id']}", "kind": "launch", "name": l["name"],
                         "subtitle": f"Launch {start[:16].replace('T', ' ')}Z{'' if l['date_firm'] else ' (date not firm)'} · {l['provider']} · {l['orbit']}"
                                     + (f" · ~{l['insertion_alt_km']:.0f} km (assumed)" if l["insertion_alt_km"] else ""),
                         "net": start, "track": {"alt_km": l["insertion_alt_km"], "inc_deg": _assumed_inc(l), "pad_lat": l["pad_lat"], "pad_lon": l["pad_lon"],
                                                 "pad": l["pad"], "band_km": cola.BAND_KM} if l["insertion_alt_km"] and l["pad_lat"] is not None else None,
                         "objects": objects, "weather": weather, **combine("launch", l["name"], objects, weather)})
    return {"generated_at": now.isoformat(timespec="seconds"), "missions": missions,
            "thresholds": [
                "Combined risk is the higher of the two checks.",
                "Other objects, satellites: HIGH = approach under 1 km with a worst-case collision chance of 1 in 10,000 or more; MEDIUM = under 1 km or that chance; LOW = any approach under 5 km; NONE = nothing within 5 km.",
                "Other objects, launches: crowding of the target altitude only (MEDIUM at 2,000+ active satellites within 25 km, LOW at 50+). Never HIGH, because no intersect can be predicted before launch.",
                "Space weather: NONE/LOW/MEDIUM/HIGH map to the app's NOMINAL/WATCH/ELEVATED/HIGH-or-SEVERE mission levels.",
                "All thresholds are prototype screening values for operator review, not operational criteria.",
            ]}
