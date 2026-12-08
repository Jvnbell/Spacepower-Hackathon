"""Translate space weather conditions into mission-impact assessments.

Impact text paraphrases the NOAA Space Weather Scales; drag and orbit-prediction
numbers come from NRLMSIS 2.1. Recommended actions are operator-facing guidance.
"""
from .drag import QUIET_AP, drag_assessment
from .scales import ELECTRON_ALERT_PFU, SCALE_TEXT, flare_class, g_scale, r_scale, s_scale

LEVELS = ["NOMINAL", "WATCH", "ELEVATED", "HIGH", "SEVERE"]
NOAA_SCALES = "NOAA Space Weather Scales"
MSIS = "NRLMSIS 2.1 thermosphere model"

G_TEXT = {
    1: "Weak power-grid fluctuations; minor impact on satellite operations.",
    2: "Possible changes in drag affect orbit predictions; HF fades at higher latitudes.",
    3: "Surface charging, increased LEO drag, intermittent satellite navigation problems, intermittent HF.",
    4: "Surface charging and tracking problems; satellite navigation degraded for hours; HF sporadic.",
    5: "Extensive surface charging, orientation, uplink/downlink and tracking problems; satellite navigation degraded for days; HF impossible in many areas.",
}
R_TEXT = {
    1: "Minor HF degradation on the sunlit side; occasional loss of contact.",
    2: "Limited HF blackout on the sunlit side for tens of minutes.",
    3: "Wide-area HF blackout for about an hour on the sunlit side; low-frequency navigation degraded.",
    4: "HF blackout on most of the sunlit side for 1-2 hours; minor satellite navigation disruptions on the sunlit side.",
    5: "Complete HF blackout on the sunlit side for hours; increased satellite navigation errors for several hours.",
}
S_TEXT = {
    1: "Minor HF impacts in polar regions.",
    2: "Infrequent single-event upsets; small HF effects in polar regions; polar navigation possibly affected.",
    3: "Single-event upsets, noise in imaging systems, degraded polar HF; EVA radiation hazard avoidance recommended.",
    4: "Memory device problems, imaging noise, star-tracker orientation problems; polar HF blackout; unavoidable EVA radiation hazard.",
    5: "Satellites may be rendered useless; star trackers unable to locate sources; complete polar HF blackout.",
}


def _inp(name, value, unit, source):
    return {"name": name, "value": value, "unit": unit, "source": source}


def _mission(mid, name, sev, headline, impact, action, reasoning, inputs, assets=(), confidence="NOAA scale"):
    return {
        "id": mid, "mission": name, "severity": sev, "level": LEVELS[sev], "headline": headline,
        "impact": impact, "action": action, "reasoning": reasoning, "inputs": inputs,
        "assets": list(assets), "confidence": confidence,
    }


def _drivers(env):
    xr, pr = env.get("xray_flux"), env.get("proton_pfu")
    return g_scale(env["kp"]), (r_scale(xr) if xr is not None else None), (s_scale(pr) if pr is not None else None)


def dst_class(dst_min: float) -> str:
    """Storm class by minimum Dst (Gonzalez et al. 1994 convention)."""
    return "super storm" if dst_min <= -250 else "intense storm" if dst_min <= -100 else "moderate storm" if dst_min <= -50 else "weak disturbance" if dst_min <= -30 else "quiet"


def _base_inputs(env, G, R, S):
    src = env["source"]
    inputs = [_inp("Kp", round(env["kp"], 2), "", src), _inp("G-scale", f"G{G}", SCALE_TEXT[G], NOAA_SCALES)]
    if env.get("dst") is not None:
        inputs.append(_inp("Dst", round(env["dst"]), f"nT ({dst_class(env['dst_min_24h'])}; 24 h min {env['dst_min_24h']:.0f} nT)",
                           "Kyoto WDC quicklook Dst via NOAA SWPC (provisional)"))
    if R is not None:
        inputs.append(_inp("GOES X-ray", flare_class(env["xray_flux"]), f"R{R}", src))
    if S is not None:
        inputs.append(_inp("GOES >=10 MeV protons", round(env["proton_pfu"], 2), f"pfu (S{S})", src))
    return inputs


def pnt(env, G, R, assets):
    sev = max([0, 1, 1, 2, 3, 4][G], [0, 1, 1, 2, 3, 4][R or 0])
    parts = []
    if G >= 3:
        parts.append(f"G{G}: {G_TEXT[G]}")
    if (R or 0) >= 3:
        parts.append(f"R{R}: {R_TEXT[R]}")
    impact = " ".join(parts) or "GNSS service within normal space weather error budget."
    action = {
        0: "No action.",
        1: "Monitor. Expect minor high-latitude GNSS scintillation.",
        2: "Notify PNT users of intermittent errors; prefer dual-frequency/SBAS receivers; cross-check timing references.",
        3: "Issue PNT degradation advisory for hours; fall back to alternate PNT for precision tasks; avoid high-latitude precision ops.",
        4: "Assume GNSS degraded for days; activate alternate PNT plan; brief all supported units.",
    }[sev]
    reasoning = [f"Geomagnetic level G{G} (Kp {env['kp']:.1f}) drives ionospheric scintillation and TEC gradients."]
    if R is not None:
        reasoning.append(f"Solar flare level R{R} affects dayside ionosphere.")
    ids = [a["norad_id"] for a in assets if a["role"] == "navigation"]
    inputs = _base_inputs(env, G, R, None)
    tec = env.get("tec")
    if tec:
        hemi = f"{abs(tec['max_lat']):.0f}{'N' if tec['max_lat'] >= 0 else 'S'} {abs(tec['max_lon']):.0f}{'E' if tec['max_lon'] >= 0 else 'W'}"
        reasoning.append(f"Measured ionosphere (NOAA GloTEC): peak vertical TEC {tec['max_tecu']:.0f} TECU near {hemi}, "
                         f"about {tec['l1_delay_m']:.0f} m of uncorrected L1 vertical range delay for single-frequency receivers "
                         f"(global median {tec['median_tecu']:.0f} TECU). Dual-frequency receivers remove most of this. Context only: severity is set by the NOAA scales.")
        inputs.append(_inp("GloTEC peak vertical TEC", tec["max_tecu"], f"TECU near {hemi} ({tec['time']})", "NOAA SWPC GloTEC"))
        inputs.append(_inp("L1 range delay at peak TEC", tec["l1_delay_m"], "m (0.162 m per TECU)", "Ionospheric first-order delay 40.3*TEC/f^2"))
    return _mission("pnt", "PNT (GPS)", sev, f"GNSS accuracy: {LEVELS[sev].lower()}", impact, action, reasoning, inputs, ids)


def hf(env, G, R, S):
    sev = max([0, 1, 2, 3, 4, 4][R or 0], [0, 1, 2, 3, 4, 4][S or 0], [0, 0, 1, 1, 2, 3][G])
    parts = [f"R{R}: {R_TEXT[R]}" for _ in [0] if R] + [f"S{S}: {S_TEXT[S]}" for _ in [0] if S]
    if G >= 2:
        parts.append(f"G{G}: high-latitude HF fading.")
    action = {
        0: "No action.",
        1: "Monitor; use higher frequencies on sunlit paths.",
        2: "Shift to higher HF frequencies or SATCOM backup for sunlit/polar paths; expect short outages.",
        3: "Move critical traffic off HF to SATCOM/landline; plan for ~1 hour sunlit-side blackouts.",
        4: "Treat HF as unavailable on affected paths; execute comms PACE plan alternate/contingency.",
    }[sev]
    reasoning = ["X-ray flares ionize the dayside D-region (absorption)." if R is not None else "No X-ray data in this dataset.",
                 "Energetic protons cause polar cap absorption." if S is not None else "No proton data in this dataset."]
    return _mission("hf", "HF communications", sev, f"HF propagation: {LEVELS[sev].lower()}",
                    " ".join(parts) or ("HF propagation normal." if R is not None else "No flare/proton data for this period; geomagnetic HF effects only."),
                    action, reasoning, _base_inputs(env, G, R, S))


def satcom(env, G, S, assets):
    e = env.get("electron_pfu")
    e_sev = 0 if e is None else (3 if e >= 10 * ELECTRON_ALERT_PFU else 2 if e >= ELECTRON_ALERT_PFU else 0)
    sev = max([0, 0, 1, 2, 3, 4][G], e_sev, [0, 0, 1, 2, 3, 4][S or 0])
    parts = []
    if e_sev:
        parts.append(f">=2 MeV electrons at {e:,.0f} pfu (alert threshold {ELECTRON_ALERT_PFU:,.0f}): elevated internal (deep dielectric) charging risk for GEO/MEO spacecraft.")
    if G >= 3:
        parts.append("Surface charging and UHF/L-band scintillation likely.")
    if (S or 0) >= 2:
        parts.append("Single-event upsets possible in payload electronics.")
    action = {
        0: "No action.",
        1: "Monitor link margins.",
        2: "Defer non-essential commanding and software loads on GEO/MEO assets; watch for phantom commands and anomalies; increase link margin.",
        3: "Postpone critical manoeuvres and uploads; staff anomaly response; pre-position alternate SATCOM paths.",
        4: "Expect SATCOM anomalies and outages; execute continuity plan.",
    }[sev]
    inputs = _base_inputs(env, G, None, S)
    if e is not None:
        inputs.append(_inp("GOES >=2 MeV electrons", round(e, 0), "pfu", env["source"]))
    ids = [a["norad_id"] for a in assets if a["role"] in ("satcom", "navigation")]
    return _mission("satcom", "SATCOM / GEO health", sev, f"Spacecraft charging & link risk: {LEVELS[sev].lower()}",
                    " ".join(parts) or "No charging or scintillation concern.", action,
                    ["Relativistic electrons penetrate shielding and build charge in dielectrics.",
                     "Geomagnetic storms inject hot plasma that charges spacecraft surfaces."], inputs, ids)


def sensors(env, S, assets):
    e = env.get("electron_pfu")
    sev = max([0, 0, 1, 2, 3, 4][S or 0], 1 if e is not None and e >= ELECTRON_ALERT_PFU else 0)
    action = {
        0: "No action.",
        1: "Flag imagery/star-tracker noise for analysts.",
        2: "Expect upsets and image noise; schedule memory scrubs; caveat sensor products.",
        3: "Safe sensitive payloads; expect star-tracker dropouts; reduce tasking confidence.",
        4: "Protect payloads (safe mode); expect loss of sensor products.",
    }[sev]
    ids = [a["norad_id"] for a in assets if a["role"] == "sensor"]
    if S:
        impact = f"S{S}: {S_TEXT[S]}"
    elif e is not None and e >= ELECTRON_ALERT_PFU:
        impact = "Elevated >=2 MeV electrons: possible star-tracker and detector noise on MEO/GEO sensors."
    elif S is None:
        impact = "Not assessed: no proton data for this period."
    else:
        impact = "Radiation environment does not threaten sensor payloads."
    return _mission("sensors", "Sensors / payload health", sev, f"Radiation effects on sensors: {LEVELS[sev].lower()}",
                    impact, action,
                    ["Energetic particles cause single-event upsets and detector noise."], _base_inputs(env, 0, None, S)[2:] or
                    [_inp("Proton data", "not available", "", env["source"])], ids)


def _drag_severity(d, G):
    err, ratio = d["track_error_24h_km"], d["density_ratio"]
    by_err = 0 if err < 2 else 1 if err < 10 else 2 if err < 50 else 3 if err < 150 else 4
    cap = 1 if ratio < 1.05 else 2 if ratio < 1.10 else 3 if ratio < 1.15 else 4
    return max(min(by_err, cap), [0, 1, 2, 3, 3, 4][G])


def orbit(env, G, assets):
    date = env["time"][:16]
    rows = []
    for a in assets:
        if a["regime"] != "LEO":
            continue
        d = drag_assessment(a["alt_km"], env["f107"], env["f107a"], env["ap"], a["bc"], date)
        rows.append((a, d, _drag_severity(d, G)))
    if not rows:
        return None, {}
    worst_a, worst_d, sev = max(rows, key=lambda r: (r[2], r[1]["track_error_24h_km"]))
    pct = (worst_d["density_ratio"] - 1) * 100
    impact = (f"Thermospheric density at {worst_d['alt_km']:.0f} km is {pct:+.0f}% vs a quiet (Kp 2) baseline. "
              f"Unmodeled drag grows along-track prediction error by ~{worst_d['track_error_24h_km']:.1f} km in 24 h "
              f"for {worst_a['name']}.")
    if "lifetime_now_days" in worst_d:
        impact += (f" Orbit lifetime to {150} km: {worst_d['lifetime_now_days']:.1f} d vs "
                   f"{worst_d['lifetime_quiet_days']:.1f} d in quiet conditions.")
    action = {
        0: "No action.",
        1: "Monitor; refresh element sets on normal schedule.",
        2: "Increase tracking/OD update cadence for LEO assets; widen conjunction screening volumes.",
        3: "Request priority sensor tasking for LEO custody; re-screen conjunctions with inflated covariance; delay low-altitude deployments or orbit-raise burns until drag subsides.",
        4: "Hold launches/deployments to low orbits; prioritise custody of low-perigee objects; expect element sets to go stale within hours; prepare for unplanned reentries.",
    }[sev]
    inputs = [
        _inp("ap (3-h, 9-h mean)", round(env["ap"], 1), "", env["source"]),
        _inp("F10.7 / 81-day", f"{env['f107']:.0f} / {env['f107a']:.0f}", "sfu", env["source"]),
        _inp("Density ratio", round(worst_d["density_ratio"], 3), f"at {worst_d['alt_km']:.0f} km", MSIS),
        _inp("24 h along-track error", round(worst_d["track_error_24h_km"], 2), "km", "ds = 3/4 n da t^2"),
    ]
    reasoning = [f"Geomagnetic heating (ap {env['ap']:.0f} vs quiet {QUIET_AP:.0f}) expands the thermosphere.",
                 "Extra drag lowers the orbit faster than element sets assume, so predicted positions drift."]
    per_asset = {a["norad_id"]: {**d, "severity": s} for a, d, s in rows}
    m = _mission("orbit", "Orbit prediction & custody", sev, f"LEO drag & tracking error: {LEVELS[sev].lower()}",
                 impact, action, reasoning, inputs, [a["norad_id"] for a, _, s in rows if s >= 1] or [worst_a["norad_id"]],
                 confidence="Physics model (NRLMSIS 2.1)")
    return m, per_asset


def human(env, S, assets):
    if not any(a["role"] == "crewed" for a in assets):
        return None
    sev = [0, 1, 2, 3, 4, 4][S or 0]
    action = {0: "No action.", 1: "Monitor radiation.", 2: "Review EVA timeline; prepare shelter.",
              3: "Postpone EVAs; crew radiation avoidance.", 4: "Crew to shielded areas."}[sev]
    return _mission("human", "Human spaceflight", sev, f"Crew radiation risk: {LEVELS[sev].lower()}",
                    f"S{S}: {S_TEXT[S]}" if S else ("Not assessed: no proton data for this period." if S is None else "No radiation storm."), action,
                    ["Solar energetic protons raise crew dose, especially during EVA."],
                    _base_inputs(env, 0, None, S)[2:] or [_inp("Proton data", "not available", "", env["source"])],
                    [a["norad_id"] for a in assets if a["role"] == "crewed"])


def assess(env: dict, assets: list[dict]) -> dict:
    G, R, S = _drivers(env)
    orbit_m, drag = orbit(env, G, assets)
    missions = [m for m in (pnt(env, G, R, assets), hf(env, G, R, S), satcom(env, G, S, assets),
                            sensors(env, S, assets), orbit_m, human(env, S, assets)) if m]
    missions.sort(key=lambda m: -m["severity"])
    asset_sev = {}
    for m in missions:
        for i in m["assets"]:
            asset_sev[i] = max(asset_sev.get(i, 0), m["severity"])
    for i, d in drag.items():
        asset_sev[i] = max(asset_sev.get(i, 0), d["severity"])
    overall = missions[0]["severity"] if missions else 0
    return {
        "env": env,
        "scales": {"G": G, "R": R, "S": S},
        "overall": {"severity": overall, "level": LEVELS[overall]},
        "missions": missions,
        "assets": [{"norad_id": a["norad_id"], "name": a["name"], "role": a["role"], "mission": a["mission"],
                    "regime": a["regime"], "alt_km": a["alt_km"], "severity": asset_sev.get(a["norad_id"], 0),
                    "drag": drag.get(a["norad_id"])} for a in assets],
    }
