"""Launch and early-orbit courses of action (COAs) under forecast space weather.

Each COA is scored with the same NRLMSIS 2.1 drag model used elsewhere in the app, evaluated over
the exposure window a newly deployed spacecraft spends at its insertion altitude.
"""
from datetime import datetime, timedelta, timezone
from statistics import mean

from . import events, launches, sources
from .drag import QUIET_AP, drag_assessment, orbit_avg_density
from .impacts import LEVELS
from .scales import g_scale, kp_to_ap

STEP_H = 3
DEFAULT_EXPOSURE_H = 72.0  # time at insertion altitude before orbit raising (assumption)
LOW_DRAG_BC_FACTOR = 0.5   # knife-edge / minimum cross-section attitude (assumption)
MAX_SLIP_H = 7 * 24
COST = {"proceed": 0, "mitigate": 1, "slip_short": 2, "raise": 3, "slip_long": 4}


def _dt(s: str) -> datetime:
    d = datetime.fromisoformat(s.replace("Z", "+00:00"))
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def orbit_severity(d: dict) -> int:
    """Physics-only drag severity for one orbit (no geomagnetic floor) so altitudes are comparable."""
    err, ratio = d["track_error_24h_km"], d["density_ratio"]
    by_err = 0 if err < 2 else 1 if err < 10 else 2 if err < 50 else 3 if err < 150 else 4
    cap = 1 if ratio < 1.05 else 2 if ratio < 1.10 else 3 if ratio < 1.15 else 4
    return min(by_err, cap)


def forecast_series() -> list[dict]:
    """NOAA 3-hourly Kp (observed/estimated/predicted) extended with the 27-day outlook (daily, lower confidence)."""
    out = [{"time": r["time"], "kp": r["kp"], "ap": kp_to_ap(r["kp"]), "kind": r["kind"] or "predicted"}
           for r in sources.kp_series()]
    last = max((_dt(r["time"]) for r in out), default=None)
    f107_by_date = {}
    for o in sources.outlook27():
        f107_by_date[o["date"]] = o["f107"]
        day = _dt(o["date"] + "T00:00:00Z")
        for h in range(0, 24, STEP_H):
            t = day + timedelta(hours=h)
            if last is None or t > last:
                out.append({"time": t.isoformat(), "kp": o["kp"], "ap": o["ap"], "kind": "outlook"})
    for r in out:
        r["f107"] = f107_by_date.get(r["time"][:10])
    return sorted(out, key=lambda r: r["time"])


def archive_series(event_id: str) -> list[dict]:
    ev = events.load(event_id)
    return [{"time": s["time"].replace("Z", "+00:00"), "kp": s["kp"], "ap": s["ap"] if s["ap"] is not None else kp_to_ap(s["kp"]),
             "kind": "archive", "f107": s["f107"], "f107a": s["f107a"]} for s in ev["steps"]]


def window(series: list[dict], start: datetime, hours: float) -> dict | None:
    end = start + timedelta(hours=hours)
    if not series or end > _dt(series[-1]["time"]) + timedelta(hours=STEP_H) or start < _dt(series[0]["time"]):
        return None
    rows = [r for r in series if _dt(r["time"]) + timedelta(hours=STEP_H) > start and _dt(r["time"]) < end]
    if not rows:
        return None
    aps = [r["ap"] for r in rows]
    ap9 = max(mean(aps[max(0, i - 2): i + 1]) for i in range(len(aps)))
    peak = max(rows, key=lambda r: r["kp"])
    kinds = {r["kind"] for r in rows}
    conf = ("Lower confidence: includes NOAA 27-day outlook (daily max Kp / daily Ap)" if "outlook" in kinds
            else "Hindsight: archived observed Kp (GFZ), not the forecast available at the time" if kinds == {"archive"}
            else "NOAA SWPC 3-day forecast (3-hourly Kp)")
    return {"kp_max": peak["kp"], "kp_max_time": peak["time"], "g": g_scale(peak["kp"]), "ap_eff": round(ap9, 1),
            "confidence": conf, "kinds": sorted(kinds),
            "f107": next((r["f107"] for r in rows if r.get("f107")), None),
            "f107a": next((r.get("f107a") for r in rows if r.get("f107a")), None)}


def evaluate(alt_km: float, bc: float, start: datetime, hours: float, series: list[dict], f107: float, f107a: float) -> dict | None:
    w = window(series, start, hours)
    if w is None:
        return None
    f107 = w["f107"] or f107
    f107a = w["f107a"] or f107a
    d = drag_assessment(alt_km, f107, f107a, w["ap_eff"], bc, start.strftime("%Y-%m-%dT12:00"))
    sev = orbit_severity(d)
    return {
        **w, "alt_km": round(alt_km, 1), "bc": bc, "exposure_h": hours, "severity": sev, "level": LEVELS[sev],
        "density_ratio": round(d["density_ratio"], 3),
        "decay_km_day": round(d["decay_now_m_per_day"] / 1e3, 2),
        "decay_quiet_km_day": round(d["decay_quiet_m_per_day"] / 1e3, 2),
        "track_error_24h_km": round(d["track_error_24h_km"], 1),
        "altitude_loss_km": round(d["decay_now_m_per_day"] / 1e3 * hours / 24, 1),
        "lifetime_days": round(d["lifetime_now_days"], 1) if "lifetime_now_days" in d else None,
        "lifetime_quiet_days": round(d["lifetime_quiet_days"], 1) if "lifetime_quiet_days" in d else None,
    }


def _coa(cid, title, kind, ev, summary, actions, tradeoffs, feasible=True, delay_h=0.0, alt_delta_km=0.0):
    return {"id": cid, "title": title, "kind": kind, "eval": ev, "summary": summary, "actions": actions,
            "tradeoffs": tradeoffs, "feasible": feasible and ev is not None, "delay_h": delay_h,
            "alt_delta_km": alt_delta_km, "severity": ev["severity"] if ev else None,
            "level": ev["level"] if ev else "NOT ASSESSED", "cost_rank": COST[kind]}


def build_coas(name: str, start_iso: str, alt_km: float, bc: float, series: list[dict], f107: float, f107a: float,
               exposure_h: float = DEFAULT_EXPOSURE_H, launch_factors: list[str] | None = None) -> dict:
    start = _dt(start_iso)
    plan = evaluate(alt_km, bc, start, exposure_h, series, f107, f107a)
    horizon = series[-1]["time"] if series else None
    base = {"name": name, "start": start.isoformat(), "alt_km": alt_km, "bc": bc, "exposure_h": exposure_h,
            "forecast_horizon": horizon, "launch_factors": launch_factors or [],
            "assumptions": [
                f"Spacecraft stays {exposure_h:.0f} h at {alt_km:.0f} km insertion altitude before orbit raising.",
                f"Ballistic coefficient Cd*A/m = {bc:.3f} m^2/kg; low-drag attitude halves it.",
                f"Drag severity compares NRLMSIS 2.1 density at forecast ap vs quiet ap {QUIET_AP:.0f}, scored on 24 h unmodeled along-track error.",
                "Exposure ap is the worst 9-hour mean in the window (conservative).",
            ]}
    if plan is None:
        return {**base, "status": "beyond_horizon", "plan": None, "coas": [], "recommended": None,
                "message": f"Launch window extends past the forecast horizon ({horizon[:10] if horizon else 'n/a'}). Re-assess when it enters the 27-day outlook; 3-hourly fidelity begins 3 days out."}

    coas = [_coa("COA-1", "Proceed as planned", "proceed", plan,
                 f"Launch at {start:%d %b %H:%MZ}; deploy at {alt_km:.0f} km. Peak Kp {plan['kp_max']:.1f} (G{plan['g']}) in the exposure window; "
                 f"density {plan['density_ratio']:.2f}x quiet, ~{plan['track_error_24h_km']:.0f} km/24 h unmodeled track error.",
                 ["Standard launch-day space weather check-in with the weather provider."],
                 ["No schedule or performance cost."] if plan["severity"] <= 1 else ["Accepts elevated drag loss and degraded early-orbit custody."])]

    target = 1
    slip = None
    if plan["severity"] > target:
        for k in range(1, MAX_SLIP_H // STEP_H + 1):
            ev = evaluate(alt_km, bc, start + timedelta(hours=STEP_H * k), exposure_h, series, f107, f107a)
            if ev is None:
                break
            if ev["severity"] <= target:
                slip = (STEP_H * k, ev)
                break
    if plan["severity"] <= target:
        coas.append(_coa("COA-2", "Slip launch", "slip_short", plan, "Not required: planned window already at or below WATCH.",
                         [], [], feasible=False))
    elif slip:
        h, ev = slip
        coas.append(_coa("COA-2", f"Slip launch {h:.0f} h", "slip_short" if h <= 24 else "slip_long", ev,
                         f"Earliest window where drag risk falls to {ev['level']}: {start + timedelta(hours=h):%d %b %H:%MZ}. Peak Kp {ev['kp_max']:.1f}, density {ev['density_ratio']:.2f}x quiet.",
                         ["Coordinate new range slot with the launch provider and Space Launch Delta.",
                          "Re-run this assessment at each NOAA forecast issue (00/12Z) until launch."],
                         [f"{h:.0f} h schedule slip; range and recovery-asset rescheduling.",
                          "Forecast skill beyond 24-48 h is limited; window may move again."], delay_h=h))
    else:
        coas.append(_coa("COA-2", "Slip launch", "slip_long", None,
                         f"No window within {MAX_SLIP_H // 24} days (or the forecast horizon) brings risk to WATCH.", [], [], feasible=False))

    raise_ev = None
    if plan["severity"] > target:
        for alt2 in range(int(alt_km) + 10, int(alt_km) + 260, 10):
            ev = evaluate(alt2, bc, start, exposure_h, series, f107, f107a)
            if ev and ev["severity"] <= target:
                raise_ev = ev
                break
    if plan["severity"] <= target:
        coas.append(_coa("COA-3", "Raise insertion altitude", "raise", plan, "Not required: planned insertion already at or below WATCH.", [], [], feasible=False))
    elif raise_ev:
        d = raise_ev["alt_km"] - alt_km
        coas.append(_coa("COA-3", f"Raise insertion to {raise_ev['alt_km']:.0f} km", "raise", raise_ev,
                         f"Keep the window; insert {d:.0f} km higher. Density {raise_ev['density_ratio']:.2f}x quiet, ~{raise_ev['track_error_24h_km']:.0f} km/24 h track error.",
                         ["Request a revised trajectory / insertion target from the launch provider.",
                          "Update conjunction screening (CARA/18 SDS) for the new insertion orbit."],
                         ["Uses vehicle performance margin: fewer payloads per launch or reduced recovery margin.",
                          "Higher insertion means a longer passive-deorbit time if a satellite fails before raising."],
                         alt_delta_km=d))
    else:
        coas.append(_coa("COA-3", "Raise insertion altitude", "raise", None, "No altitude within +250 km brings risk to WATCH.", [], [], feasible=False))

    mit = evaluate(alt_km, bc * LOW_DRAG_BC_FACTOR, start, min(24.0, exposure_h), series, f107, f107a)
    coas.append(_coa("COA-4", "Proceed with drag mitigations", "mitigate", mit,
                     "Launch on time; fly low-drag attitude immediately after deployment and start orbit raising within 24 h."
                     + (f" Density {mit['density_ratio']:.2f}x quiet, altitude loss ~{mit['altitude_loss_km']:.1f} km before raising." if mit else ""),
                     ["Command minimum cross-section attitude at separation.",
                      "Expedite checkout so propulsion is available within 24 h.",
                      "Request priority SSN tracking and element-set refresh every 6-8 h during the storm."],
                     ["Relies on early-orbit checkout succeeding; spacecraft in safe mode cannot raise orbit.",
                      "Low-drag attitude assumption (half cross-section) is a planning estimate."]))

    feasible = [c for c in coas if c["feasible"]]
    best = min(feasible, key=lambda c: (c["severity"], c["cost_rank"])) if feasible else None
    return {**base, "status": "assessed", "plan": plan, "coas": coas, "recommended": best["id"] if best else None}


def _launch_factors(start: datetime) -> list[str]:
    out = []
    o = sources.outlook(datetime.now(timezone.utc).isoformat())
    months = {m: i for i, m in enumerate(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], 1)}
    for d in o["days"]:
        try:
            y, mon, day = d["date"].split("-") if "-" in d["date"] else (None, None, None)
            same = y and int(y) == start.year and int(mon) == start.month and int(day) == start.day
        except ValueError:
            same = False
        if same:
            if d["s1_plus_prob"] is not None:
                out.append(f"NOAA S1+ radiation storm probability {d['s1_plus_prob']:.0f}% on launch day (avionics single-event upsets).")
            if d["r1_r2_prob"] is not None:
                out.append(f"NOAA R1-R2 radio blackout probability {d['r1_r2_prob']:.0f}% (HF range / telemetry links on the sunlit side).")
    _ = months
    return out


def for_launch(launch: dict, alt_km: float | None = None, bc: float | None = None, exposure_h: float | None = None) -> dict:
    alt = alt_km if alt_km is not None else launch["insertion_alt_km"]
    meta = {k: launch[k] for k in ("id", "name", "net", "window_start", "status", "orbit", "provider", "rocket", "pad", "location",
                                     "date_firm", "insertion_note", "drag_relevant")}
    env = sources.live_env()
    start = launch["window_start"] or launch["net"]
    brief = _brief(launch, env, forecast_series(), alt, bc, exposure_h)
    if not alt or not launch["drag_relevant"]:
        return {"launch": meta, "status": "not_applicable", "coas": [], "plan": None, "recommended": None, "brief": brief,
                "message": f"{launch['orbit']} mission: no extended low-altitude exposure, so drag COAs do not apply. See the Go/No-Go briefing for radiation, comms and charging."}
    res = build_coas(launch["name"], start, alt, bc or launch["bc"], forecast_series(), env["f107"], env["f107a"],
                     exposure_h or DEFAULT_EXPOSURE_H, _launch_factors(_dt(start)))
    if not launch["date_firm"]:
        res["assumptions"].insert(0, f"Launch date precision is '{launch['net_precision']}'; NET date used as a placeholder.")
    res["assumptions"].insert(0, launch["insertion_note"])
    return {"launch": meta, **res, "brief": brief}


def _brief(launch: dict, env: dict, series: list[dict], alt_km=None, bc=None, exposure_h=None, days=None) -> dict | None:
    from .launchbrief import build
    start = launch["window_start"] or launch["net"]
    if not start:
        return None
    if days is None:
        days = sources.outlook(datetime.now(timezone.utc).isoformat())["days"]
    return build(start, launch["orbit"], alt_km if alt_km is not None else launch["insertion_alt_km"], bc or launch["bc"],
                 exposure_h or DEFAULT_EXPOSURE_H, bool(launch["drag_relevant"] and (alt_km or launch["insertion_alt_km"])),
                 series, env, days, env["f107"], env["f107a"], now=datetime.now(timezone.utc))


def launch_board() -> list[dict]:
    now = datetime.now(timezone.utc)
    series = forecast_series()
    env = sources.live_env()
    days = sources.outlook(now.isoformat())["days"]
    out = []
    for l in launches.upcoming():
        start = l["window_start"] or l["net"]
        row = {k: l[k] for k in ("id", "name", "net", "status", "orbit", "provider", "location", "date_firm", "insertion_alt_km", "drag_relevant")}
        row["severity"], row["level"], row["kp_max"] = None, "N/A", None
        b = _brief(l, env, series, days=days) if start and _dt(start) >= now - timedelta(hours=6) else None
        row["call"], row["call_driver"] = (b["call"], next((c["name"] for c in b["criteria"] if b["severity"] and c["severity"] == b["severity"]), None)) if b else (None, None)
        if start and l["drag_relevant"] and l["insertion_alt_km"] and _dt(start) >= now - timedelta(hours=6):
            ev = evaluate(l["insertion_alt_km"], l["bc"], _dt(start), DEFAULT_EXPOSURE_H, series, env["f107"], env["f107a"])
            if ev:
                row.update(severity=ev["severity"], level=ev["level"], kp_max=ev["kp_max"], confidence=ev["confidence"])
            else:
                row["level"] = "BEYOND HORIZON"
        elif not l["drag_relevant"]:
            row["level"] = "NOT APPLICABLE"
        out.append(row)
    return out


def replay_coas(event_id: str = "starlink-2022") -> dict:
    ev = events.load(event_id)
    dep = ev["deployment_asset"]
    series = archive_series(event_id)
    first = series[0]
    res = build_coas(dep["name"], dep["deploy_time"], dep["alt_km"], dep["bc"], series, first["f107"], first["f107a"])
    res["assumptions"].insert(0, "Hindsight replay: archived observed Kp is used as a perfect forecast. Real decisions would use the NOAA forecast issued at the time.")
    from .launchbrief import build
    res["brief"] = build(dep["deploy_time"], "LEO", dep["alt_km"], dep["bc"], DEFAULT_EXPOSURE_H, True, series,
                         f107=first["f107"], f107a=first["f107a"], hindsight=True)
    return {"launch": {"id": event_id, "name": ev["title"], "net": dep["deploy_time"], "window_start": dep["deploy_time"],
                       "status": "Historical", "orbit": "LEO", "provider": "SpaceX", "rocket": "Falcon 9 Block 5",
                       "pad": "LC-39A", "location": "Kennedy Space Center", "date_firm": True,
                       "insertion_note": f"Reported ~{dep['alt_km']:.0f} km deployment orbit (synthetic {dep['inc_deg']}° circular)",
                       "drag_relevant": True}, **res, "series": series}


def recent_object_risks() -> list[dict]:
    """Recently launched objects (CelesTrak TLE) screened against the next 72 h of forecast weather."""
    env = sources.live_env()
    series = forecast_series()
    now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    w = window(series, now, DEFAULT_EXPOSURE_H)
    out = []
    for g in launches.recent_objects():
        leo = [o for o in g["objects"] if o["perigee_km"] < 700]
        row = {"launch_designator": g["launch_designator"], "launch": {k: g["launch"][k] for k in ("name", "net", "orbit", "provider")},
               "n_objects": len(g["objects"]), "n_leo": len(leo),
               "lowest": g["objects"][0], "severity": 0, "level": LEVELS[0], "action": "Routine custody.", "forecast": None}
        if leo and w:
            o = leo[0]
            alt = max(o["perigee_km"], 120.0)
            date = now.strftime("%Y-%m-%dT12:00")
            rho_now = orbit_avg_density(round(alt), env["f107"], env["f107a"], env["ap"], date)
            rho_fc = orbit_avg_density(round(alt), env["f107"], env["f107a"], w["ap_eff"], date)
            ratio = rho_fc / rho_now
            pred = o["observed_decay_km_day"] * ratio
            extra_m_day = abs(pred - o["observed_decay_km_day"]) * 1e3
            from .drag import along_track_error_km
            err = along_track_error_km(alt, extra_m_day, 24)
            sev = 0 if err < 2 else 1 if err < 10 else 2 if err < 50 else 3 if err < 150 else 4
            reentering = o["perigee_km"] < 200 and o["observed_decay_km_day"] > 3
            if reentering:
                action = "Decaying fast: object will re-enter within days regardless of COA. Issue reentry assessment and track at high cadence."
                sev = max(sev, 3)
            elif sev >= 2:
                action = "Refresh element sets every 6-8 h; owner should expedite orbit raising or fly low-drag attitude."
            elif sev == 1:
                action = "Monitor; refresh element sets daily."
            else:
                action = "Routine custody."
            row.update(severity=sev, level=LEVELS[sev], action=action, reentering=reentering, forecast={
                "kp_max": w["kp_max"], "ap_eff": w["ap_eff"], "density_change": round(ratio, 3),
                "observed_decay_km_day": o["observed_decay_km_day"], "predicted_decay_km_day": round(pred, 3),
                "track_error_24h_km": round(err, 1), "confidence": w["confidence"]})
        out.append(row)
    return sorted(out, key=lambda r: (-r["severity"], r["launch"]["net"] or ""))
