"""Mission risk assistant: answers operator questions about the selected satellite, constellation or launch.

Every number comes from the models behind the Mission risk tab; the optional LLM only phrases the answer.
"""
import json
import math
import os
from datetime import datetime, timedelta, timezone
from statistics import median

import httpx

from . import coa, cola, constellations, launches, missions, sources
from .assets import _orbit, catalog
from .brief import chat_completion, llm_configured
from .drag import MU, QUIET_AP, R_EARTH, decay_rate_m_per_day, orbit_avg_density
from .scales import g_scale, r_scale, s_scale

MAX_TOKENS = 350
MAX_HISTORY = 6
DEFAULT_WINDOW_H = 72.0
MAX_WINDOW_H = 7 * 24.0
DRAG_MAX_ALT_KM = 2000.0
CONSTELLATION_BC = 0.01  # assumed ballistic coefficient for a representative constellation satellite

SYSTEM_PROMPT = (
    "You are the SWIM mission risk assistant on a US Space Force operations floor. "
    "Answer the operator's question about the selected {kind} using ONLY the FACTS JSON below. "
    "Do not invent numbers, objects, events or assets. Give units for every number. "
    "If the FACTS do not answer the question, say so and name what is missing. "
    "Answer in at most 150 words, starting with a one-sentence direct answer. "
    "These are screening estimates from public data, not official conjunction or launch commit decisions."
)
REFERENCE_PROMPT = (
    "\n\nREFERENCE ANSWER (computed from the FACTS by the rules engine; its numbers are correct). "
    "If it addresses the question, keep its numbers and, for orbit questions, give both the total altitude loss "
    "and the part caused by forecast space weather versus the quiet baseline. Include every number from it that answers the question:\n"
)


def _dt(v: datetime | str) -> datetime:
    d = v if isinstance(v, datetime) else coa._dt(v)
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def _iso(d: datetime) -> str:
    return d.astimezone(timezone.utc).isoformat(timespec="minutes").replace("+00:00", "Z")


def _time_frame(start: datetime | None, end: datetime | None, default_start: datetime, default_h: float = DEFAULT_WINDOW_H,
                max_h: float = MAX_WINDOW_H) -> tuple[datetime, datetime]:
    s = _dt(start) if start else default_start
    e = _dt(end) if end else s + timedelta(hours=default_h)
    if e <= s:
        e = s + timedelta(hours=default_h)
    return s, min(e, s + timedelta(hours=max_h))


def _rows_in(series: list[dict], start: datetime, end: datetime):
    """(row, segment start, segment seconds) for every forecast step overlapping [start, end)."""
    for i, r in enumerate(series):
        t0 = _dt(r["time"])
        t1 = t0 + timedelta(hours=coa.STEP_H)
        if i + 1 < len(series):
            t1 = min(t1, _dt(series[i + 1]["time"]))
        lo, hi = max(t0, start), min(t1, end)
        if hi > lo:
            yield r, lo, (hi - lo).total_seconds()


def forecast_in_window(series: list[dict], start: datetime, end: datetime) -> dict:
    rows = list(_rows_in(series, start, end))
    if not rows:
        return {"covered": False, "note": "No NOAA Kp observation or forecast covers this time frame."}
    peak = max(rows, key=lambda x: x[0]["kp"])[0]
    kinds = sorted({r["kind"] for r, _, _ in rows})
    covered_h = sum(dt for _, _, dt in rows) / 3600
    return {"covered": True, "peak_kp": peak["kp"], "peak_kp_time": _iso(_dt(peak["time"])), "peak_noaa_g_scale": g_scale(peak["kp"]),
            "mean_ap": round(sum(r["ap"] * dt for r, _, dt in rows) / (covered_h * 3600), 1),
            "hours_covered": round(covered_h, 1), "data": kinds,
            "confidence": "lower: includes the NOAA 27-day outlook (daily values)" if "outlook" in kinds else "NOAA 3-day Kp forecast (3-hourly)"}


def orbit_impact(alt_km: float, bc: float, start: datetime, end: datetime, series: list[dict], f107: float, f107a: float) -> dict:
    """Integrated drag effect of forecast space weather vs a quiet (Kp 2) baseline over [start, end).

    Piecewise-constant decay per 3-hour forecast step (NRLMSIS 2.1, circular orbit); the along-track error
    integrates ds = 3/2 n da dt, which reduces to 3/4 n da_dot t^2 for a constant extra decay rate.
    """
    hours = (end - start).total_seconds() / 3600
    if alt_km >= DRAG_MAX_ALT_KM:
        return {"applies": False, "note": f"Perigee {alt_km:.0f} km is above {DRAG_MAX_ALT_KM:.0f} km, where atmospheric drag is negligible; "
                                          "space weather affects this orbit through radiation, charging and signal effects, not decay."}
    n = math.sqrt(MU / (R_EARTH + alt_km * 1e3) ** 3)
    loss_q = loss_s = extra_a = along = covered = 0.0
    ratio_max = 0.0
    for r, lo, dt in _rows_in(series, start, end):
        date = lo.strftime("%Y-%m-%dT12:00")
        fx = r.get("f107") or f107
        rho_q = orbit_avg_density(round(alt_km, 0), fx, f107a, QUIET_AP, date)
        rho_s = orbit_avg_density(round(alt_km, 0), fx, f107a, r["ap"], date)
        dq, ds = decay_rate_m_per_day(alt_km, rho_q, bc) / 86400, decay_rate_m_per_day(alt_km, rho_s, bc) / 86400
        x = ds - dq
        along += 1.5 * n * (extra_a * dt + 0.5 * x * dt * dt)
        extra_a += x * dt
        loss_q += dq * dt
        loss_s += ds * dt
        covered += dt
        ratio_max = max(ratio_max, rho_s / rho_q)
    if not covered:
        return {"applies": True, "assessed": False, "note": "No NOAA Kp forecast covers this time frame, so the drag impact cannot be computed."}
    return {
        "applies": True, "assessed": True, "model": "NRLMSIS 2.1 density, circular-orbit decay, piecewise 3-hour NOAA Kp/ap forecast",
        "altitude_km": round(alt_km, 1), "ballistic_coefficient_m2_per_kg": bc,
        "hours_in_time_frame": round(hours, 1), "hours_with_forecast": round(covered / 3600, 1),
        "total_altitude_loss_all_drag_m": round(loss_s, 1), "altitude_loss_if_space_weather_quiet_m": round(loss_q, 1),
        "altitude_loss_caused_by_forecast_space_weather_m": round(loss_s - loss_q, 1),
        "extra_altitude_loss_percent_vs_quiet": round((loss_s / loss_q - 1) * 100, 1) if loss_q > 0 else None,
        "along_track_shift_caused_by_space_weather_km": round(abs(along) / 1e3, 2),
        "peak_density_vs_quiet": round(ratio_max, 3),
    }


def _env_facts() -> dict:
    env = sources.live_env()
    out = sources.outlook(env["time"])
    return {"time": _iso(_dt(env["time"])), "kp": env["kp"], "ap": round(env["ap"], 1), "f107_sfu": env["f107"],
            "noaa_scales": {"G": g_scale(env["kp"]), "R": r_scale(env["xray_flux"]) if env["xray_flux"] is not None else None,
                            "S": s_scale(env["proton_pfu"]) if env["proton_pfu"] is not None else None},
            "electrons_2mev_pfu": env["electron_pfu"], "dst_nT": env.get("dst"), "source": env["source"],
            "forecast_peak_kp": out["peak_kp"], "forecast_peak_time": out["peak_time"],
            "missing_feeds": env.get("missing") or []}


def _approach(a: dict) -> dict:
    return {"object": a["other"], "closest_approach_time": a["tca"], "miss_distance_km": round(a["range_km"], 3),
            "relative_speed_km_s": round(a["speed_km_s"], 1), "rating": a.get("level", "LOW"),
            "worst_case_collision_chance": f"1 in {round(1 / a['max_prob']):,}" if a.get("max_prob") else "not computed",
            "who_should_maneuver": (a.get("maneuver") or {}).get("text")}


def satellite_facts(target_id: str, start: datetime | None, end: datetime | None) -> dict | None:
    board = missions.board()
    m = next((x for x in board["missions"] if x["id"] == target_id and x["kind"] == "satellite"), None)
    if m is None:
        return None
    nid = int(target_id.split(":", 1)[1])
    asset = next(a for a in catalog() if a["norad_id"] == nid)
    s, e = _time_frame(start, end, _dt(board["generated_at"]))
    objects = m["objects"]
    if objects["level"] is not None:
        ap = sorted((a for a in objects.get("approaches") or [] if s <= _dt(a["tca"]) <= e), key=lambda a: a["range_km"])
        lvl = max((cola.LEVELS.index(a.get("level", "LOW")) for a in ap), default=0)
        objects = {"level": lvl, "label": cola.LEVELS[lvl], "approaches_within_5_km": len(ap),
                   "closest": [_approach(a) for a in ap[:8]], "method": objects.get("method")}
    else:
        objects = {"level": None, "label": "NOT ASSESSED", "summary": objects["summary"]}
    weather = m["weather"]
    combined = missions.combine("satellite", m["name"], objects, weather)
    env = sources.live_env()
    series = coa.forecast_series()
    return {
        "selected": {"kind": "satellite", "name": m["name"], "description": m["subtitle"], "norad_id": nid,
                     "orbit": {k: asset[k] for k in ("perigee_km", "apogee_km", "inc_deg", "regime")}, "orbit_data": asset.get("tle_source")},
        "time_frame": {"start": _iso(s), "end": _iso(e), "hours": round((e - s).total_seconds() / 3600, 1)},
        "combined_risk_in_time_frame": {"rating": combined["label"], "why": combined["why"], "what_to_do": combined["action"]},
        "other_objects_in_time_frame": objects,
        "space_weather_assessment": {"rating": weather["label"], "summary": weather["summary"], "when": weather.get("when"),
                                     "mission_lines": weather.get("lines") or []},
        "forecast_space_weather_in_time_frame": forecast_in_window(series, s, e),
        "orbit_impact_from_space_weather_in_time_frame": orbit_impact(asset["alt_km"], asset["bc"], s, e, series, env["f107"], env["f107a"]),
        "current_conditions": _env_facts(),
    }


def launch_facts(target_id: str) -> dict | None:
    board = missions.board()
    m = next((x for x in board["missions"] if x["id"] == target_id and x["kind"] == "launch"), None)
    lid = target_id.split(":", 1)[1]
    launch = next((l for l in launches.upcoming() if l["id"] == lid), None)
    if m is None or launch is None:
        return None
    start_iso = launch["window_start"] or launch["net"]
    env = sources.live_env()
    series = coa.forecast_series()
    facts = {
        "selected": {"kind": "launch", "name": m["name"], "description": m["subtitle"], "provider": launch["provider"],
                     "rocket": launch["rocket"], "orbit": launch["orbit"], "pad": launch["pad"], "launch_time": start_iso,
                     "date_firm": launch["date_firm"], "insertion_altitude_km": launch["insertion_alt_km"],
                     "insertion_note": launch["insertion_note"]},
        "combined_risk": {"rating": m["label"], "why": m["why"], "what_to_do": m["action"]},
        "other_objects": {"rating": m["objects"]["label"], "summary": m["objects"]["summary"]},
        "space_weather_assessment": {"rating": m["weather"]["label"], "summary": m["weather"]["summary"]},
        "current_conditions": _env_facts(),
    }
    if not start_iso:
        return facts
    s = _dt(start_iso)
    e = s + timedelta(hours=coa.DEFAULT_EXPOSURE_H)
    facts["time_frame"] = {"start": _iso(s), "end": _iso(e), "hours": coa.DEFAULT_EXPOSURE_H,
                           "meaning": "first 72 h on orbit at the insertion altitude before orbit raising (assumption)"}
    facts["forecast_space_weather_in_time_frame"] = forecast_in_window(series, s, e)
    if launch["drag_relevant"] and launch["insertion_alt_km"]:
        facts["orbit_impact_from_space_weather_in_time_frame"] = orbit_impact(launch["insertion_alt_km"], launch["bc"], s, e, series, env["f107"], env["f107a"])
    try:
        res = coa.for_launch(launch)
    except (KeyError, ValueError, TypeError):
        res = {}
    b = res.get("brief")
    if b:
        facts["go_no_go"] = {"call": b["call"], "level": b["level"],
                             "criteria": [{"hazard": c["name"], "level": c["level"], "call": c["call"], "detail": c["detail"]} for c in b["criteria"]]}
    if res.get("coas"):
        facts["courses_of_action"] = [{"id": c["id"], "title": c["title"], "level": c["level"], "feasible": c["feasible"], "summary": c["summary"]}
                                      for c in res["coas"]]
        facts["recommended_course_of_action"] = res.get("recommended")
    return facts


def _median_perigee(group: int) -> float | None:
    cat = cola.cached_catalog()
    if not cat:
        return None
    alts = [_orbit(l2)["perigee_km"] for name, (_, l2) in zip(cat["names"], cat["lines"]) if constellations.group_of(name) == group]
    return median(alts) if alts else None


def constellation_facts(target_id: str, start: datetime | None, end: datetime | None) -> dict | None:
    probe = constellations.board()
    if probe["status"] != "ready":
        return {"selected": {"kind": "constellation", "id": target_id},
                "status": probe.get("message") or probe.get("error") or "Constellation screening is not ready yet."}
    t0 = _dt(probe["generated_at"])
    horizon = float(probe["horizon_h"])
    s, e = _time_frame(start, end, t0, horizon, horizon)
    s_h = min(max((s - t0).total_seconds() / 3600, 0.0), horizon - 1)
    e_h = min(max((e - t0).total_seconds() / 3600, s_h + 1), horizon)
    s, e = t0 + timedelta(hours=s_h), t0 + timedelta(hours=e_h)
    b = constellations.board(s_h, e_h)
    c = next((x for x in b["constellations"] if x["id"] == target_id), None)
    if c is None:
        return None
    group = next(i for i, r in enumerate(constellations.REGISTRY) if r[0] == target_id)
    alt = _median_perigee(group)
    env = sources.live_env()
    series = coa.forecast_series()
    facts = {
        "selected": {"kind": "constellation", "name": c["name"], "operator": c["operator"], "satellites_in_catalog": c["members"],
                     "launched_this_year": c["launched_this_year"], "median_perigee_km": round(alt, 0) if alt else None},
        "time_frame": {"start": _iso(s), "end": _iso(e), "hours": round(e_h - s_h, 1)},
        "constellation_risk_in_time_frame": {"rating": c["label"], "summary": c["summary"], "what_to_do": c["action"],
                                             "programmatic_intervention_recommended": c["intervention"],
                                             "own_satellites_affected": c["members_affected"]},
        "approaches_between_own_satellites": c["intra"],
        "other_constellations_ranked_by_risk": [{k: p[k] for k in ("name", "operator", "approaches", "close", "close_per_day", "closest_km", "label")}
                                                for p in c["counterparts"] if p["id"] != "other"][:8],
        "unaffiliated_satellites_not_rated": next(({k: p[k] for k in ("approaches", "close", "closest_km")}
                                                   for p in c["counterparts"] if p["id"] == "other"), None),
        "closest_approaches": [{"own_satellite": a["member"], "other_satellite": a["other"], "other_group": a["other_group"],
                                "time": a["tca"], "miss_distance_km": a["range_km"]} for a in c["closest"][:5]],
        "rating_rules": f"'close' means under {b['thresholds']['close_km']} km; approaches counts are under {b['thresholds']['limit_km']} km. "
                        f"HIGH at {b['thresholds']['high_close_per_day']}+ close approaches per day with one other operator's constellation.",
        "forecast_space_weather_in_time_frame": forecast_in_window(series, s, e),
        "current_conditions": _env_facts(),
    }
    if alt:
        facts["orbit_impact_from_space_weather_in_time_frame"] = {
            **orbit_impact(alt, CONSTELLATION_BC, s, e, series, env["f107"], env["f107a"]),
            "applies_to": f"a representative satellite at the constellation's median perigee with an assumed ballistic coefficient of {CONSTELLATION_BC} m^2/kg"}
    return facts


def facts_for(kind: str, target_id: str, start: datetime | None = None, end: datetime | None = None) -> dict | None:
    if kind == "satellite":
        return satellite_facts(target_id, start, end)
    if kind == "launch":
        return launch_facts(target_id)
    return constellation_facts(target_id, start, end)


def _orbit_sentence(name: str, f: dict) -> str | None:
    o = f.get("orbit_impact_from_space_weather_in_time_frame")
    tf = f.get("time_frame")
    if not o or not tf:
        return None
    if not o["applies"] or not o.get("assessed", True):
        return o["note"]
    pct = o["extra_altitude_loss_percent_vs_quiet"]
    extra = o["altitude_loss_caused_by_forecast_space_weather_m"]
    gap = "" if o["hours_with_forecast"] >= o["hours_in_time_frame"] - 0.1 else f" The NOAA forecast covers only {o['hours_with_forecast']:.0f} h of this time frame."
    effect = (f"{extra:+,.0f} m" + (f" ({pct:+.0f}%)" if pct is not None else "") +
              (" due to space weather" if extra >= 0 else ", because the forecast is quieter than the Kp 2 baseline"))
    return (f"From {tf['start']} to {tf['end']} ({tf['hours']:.0f} h), forecast space weather lowers {name}'s orbit by about "
            f"{o['total_altitude_loss_all_drag_m']:,.0f} m at {o['altitude_km']:.0f} km, versus {o['altitude_loss_if_space_weather_quiet_m']:,.0f} m in quiet conditions: "
            f"{effect}. The difference from quiet-day drag moves the satellite about {o['along_track_shift_caused_by_space_weather_km']:.2f} km along track "
            f"from a quiet-day prediction by the end of the time frame (peak density {o['peak_density_vs_quiet']:.2f}x quiet).{gap}")


CONSTELLATION_WORDS = ("constellation", "operator", "which", "who", "pair")
ORBIT_WORDS = ("orbit", "drag", "altitude", "decay", "drift", "track", "density", "reentry", "lifetime")


def rules_answer(question: str, f: dict) -> str:
    """Deterministic answer from the facts when no LLM is configured or it is unavailable."""
    if "status" in f:
        return f["status"]
    q = question.lower()
    name = f["selected"]["name"]
    parts = []
    if any(w in q for w in ORBIT_WORDS):
        parts.append(_orbit_sentence(name, f) or f"Orbit decay is not assessed for {name}.")
    if any(w in q for w in ("weather", "kp", "storm", "solar", "flare", "radiation", "geomagnetic", "forecast", "charging")):
        sw = f.get("space_weather_assessment")
        if sw:
            parts.append(f"Space weather rating {sw['rating']}: {sw['summary']}")
        fc = f.get("forecast_space_weather_in_time_frame")
        if fc and fc.get("covered"):
            parts.append(f"In the time frame the forecast peaks at Kp {fc['peak_kp']:.2f} (NOAA G{fc['peak_noaa_g_scale']}) at {fc['peak_kp_time']}; {fc['confidence']}.")
    if any(w in q for w in ("collision", "approach", "conjunction", "debris", "close", "maneuver", "cola", "object", "miss")):
        oo = f.get("other_objects_in_time_frame") or f.get("other_objects")
        if oo and oo.get("closest"):
            c = oo["closest"][0]
            parts.append(f"Other objects rating {oo['label']}: {oo['approaches_within_5_km']} approach(es) within 5 km; closest is {c['object']} at "
                         f"{c['miss_distance_km']} km on {c['closest_approach_time']}.")
        elif oo:
            parts.append(f"Other objects rating {oo['label']}: " + (oo.get("summary") or "no approach within 5 km in this time frame."))
        cr = f.get("constellation_risk_in_time_frame")
        if cr:
            parts.append(cr["summary"])
    ranked = f.get("other_constellations_ranked_by_risk")
    if ranked is not None and any(w in q for w in CONSTELLATION_WORDS):
        if ranked:
            top = ranked[0]
            parts.append(f"Highest-risk other constellation: {top['name']} ({top['operator']}), rated {top['label']}: {top['approaches']} approach(es), "
                         f"{top['close']} close ({top['close_per_day']}/day), closest {top['closest_km']} km.")
        else:
            parts.append("No other operator's constellation comes within the screening distance in this time frame.")
    if any(w in q for w in ("go", "no-go", "launch", "slip", "coa", "course")) and f.get("go_no_go"):
        g = f["go_no_go"]
        parts.append(f"Space weather Go/No-Go call: {g['call'] or 'NOT ASSESSED'}." +
                     (f" Recommended course of action: {f['recommended_course_of_action']}." if f.get("recommended_course_of_action") else ""))
    if not parts:
        r = f.get("combined_risk_in_time_frame") or f.get("combined_risk") or f.get("constellation_risk_in_time_frame")
        parts.append(f"{name}: risk {r['rating']}. {r.get('why') or r.get('summary', '')}" + (f" What to do: {r['what_to_do']}" if r.get("what_to_do") else ""))
    return "\n".join(p for p in parts if p)


def _model_messages(kind: str, facts: dict, messages: list[dict]) -> list[dict]:
    system = (SYSTEM_PROMPT.format(kind=kind) + "\n\nFACTS:\n" + json.dumps(facts, default=str, separators=(",", ":"))
              + REFERENCE_PROMPT + rules_answer(messages[-1]["content"], facts))
    return [{"role": "system", "content": system}] + [{"role": m["role"], "content": m["content"]} for m in messages[-MAX_HISTORY:]]


def _misses_key_fact(text: str, question: str, facts: dict) -> str | None:
    """Small models misread the facts on the two most common questions; name the fact the answer is missing."""
    q, t = question.lower(), text.replace("+", "").replace("-", "")
    o = facts.get("orbit_impact_from_space_weather_in_time_frame") or {}
    if o.get("assessed") and any(w in q for w in ORBIT_WORDS) and \
            f"{abs(o['altitude_loss_caused_by_forecast_space_weather_m']):,.0f} m" not in t:
        return "did not separate the space-weather share"
    ranked = facts.get("other_constellations_ranked_by_risk")
    if ranked and any(w in q for w in CONSTELLATION_WORDS) and ranked[0]["name"].split(" (")[0].lower() not in text.lower():
        return "did not name the highest-risk constellation"
    return None


def answer(kind: str, target_id: str, messages: list[dict], start: datetime | None = None, end: datetime | None = None) -> dict | None:
    facts = facts_for(kind, target_id, start, end)
    if facts is None:
        return None
    question = messages[-1]["content"]
    meta = {"time_frame": facts.get("time_frame"), "target": facts["selected"].get("name")}
    if not llm_configured() or "status" in facts:
        return {"text": rules_answer(question, facts), "generator": "rules engine", **meta}
    try:
        choice = chat_completion(_model_messages(kind, facts, messages), MAX_TOKENS)
        text = choice["message"]["content"].strip()
        if not text:
            raise ValueError("empty answer")
        model = os.environ.get("LLM_MODEL", "llm")
        if missing := _misses_key_fact(text, question, facts):
            return {"text": rules_answer(question, facts), "generator": f"rules engine ({model} answer {missing})", **meta}
        return {"text": text, "generator": model, **meta}
    except (httpx.HTTPError, KeyError, ValueError):
        return {"text": rules_answer(question, facts), "generator": "rules engine (LLM unavailable)", **meta}
