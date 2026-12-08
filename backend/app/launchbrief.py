"""Launch Go/No-Go space weather briefing and phase-by-phase hazard timeline.

Each hazard maps a NOAA scale, a GOES reading, a NOAA outlook probability or the NRLMSIS drag
evaluation onto the app's five severity levels. GO covers NOMINAL and WATCH, CAUTION is ELEVATED
and NO-GO is HIGH or worse. The thresholds are planning defaults, not a range's published launch
commit criteria.
"""
from datetime import datetime, timedelta
from statistics import mean

from . import coa
from .impacts import LEVELS
from .scales import ELECTRON_ALERT_PFU, r_scale, s_scale

CHARGING_ORBITS = {"GTO", "GEO", "Direct-GEO", "MEO", "HEO"}
OBSERVED_VALID_H = 24  # a GOES reading is treated as persisting this long
ASCENT_H = 10 / 60
FIRST_CONTACT_H = 2.0
RAISING_H = 48.0
CHECKPOINTS = [("L-24h", 24.0, "NOAA 3-day Kp forecast and flare/radiation storm probabilities"),
               ("L-3h", 3.0, "Updated forecast plus real-time GOES X-ray, proton and solar wind data"),
               ("L-0", 0.0, "Final real-time poll at the count hold")]
NOTE = ("Commit thresholds are planning defaults (GO up to WATCH, CAUTION at ELEVATED, NO-GO at HIGH+) "
        "for the operator to tailor to the vehicle and range.")


def call(sev: int | None) -> str | None:
    return None if sev is None else "GO" if sev <= 1 else "CAUTION" if sev == 2 else "NO-GO"


def _hz(hid, name, sev, detail, actions=None):
    return {"id": hid, "name": name, "severity": sev, "level": LEVELS[sev] if sev is not None else "NOT ASSESSED",
            "call": call(sev), "detail": detail, "action": actions[sev] if actions and sev is not None else ""}


def nav(g: int | None, kp: float | None, r: int | None) -> dict:
    name = "Navigation & tracking (GNSS)"
    if g is None:
        return _hz("nav", name, None, "Beyond the Kp forecast horizon.")
    sev = max([0, 0, 1, 2, 3, 4][g], 2 if (r or 0) >= 3 else 0)
    detail = f"Kp {kp:.1f} (G{g}) forecast" + (f"; R{r} flare degrades dayside GNSS" if (r or 0) >= 3 else "") + "."
    return _hz("nav", name, sev, detail, [
        "No action.", "No action; minor high-latitude GNSS scintillation possible.",
        "Cross-check GNSS against inertial navigation; brief range safety on possible tracking dropouts.",
        "Plan for inertial-only guidance segments; make range radar the primary tracking source.",
        "Hold: GNSS and range tracking degraded for hours."])


def comms(g: int | None, r: int | None, day: dict | None) -> dict:
    sevs, parts = [], []
    if r is not None:
        sevs.append([0, 1, 2, 3, 4, 4][r])
        parts.append(f"R{r} radio blackout level now")
    if g is not None:
        sevs.append([0, 0, 0, 2, 3, 3][g])
        if g >= 3:
            parts.append(f"G{g} scintillation on UHF/L-band telemetry")
    if day and day.get("r3_plus_prob") is not None:
        p3, p12 = day["r3_plus_prob"], day.get("r1_r2_prob") or 0
        sevs.append(2 if p3 >= 25 else 1 if p3 >= 10 or p12 >= 50 else 0)
        parts.append(f"NOAA odds R1-R2 {p12:.0f}%, R3+ {p3:.0f}%")
    if not sevs:
        return _hz("comms", "Range comms & telemetry", None, "No flare data or NOAA outlook for this date.")
    detail = "; ".join(parts) or f"G{g}: no geomagnetic effect on telemetry links (no flare data or NOAA odds for this date)"
    return _hz("comms", "Range comms & telemetry", max(sevs), detail + ".", [
        "No action.", "Monitor telemetry link margins; keep backup frequencies ready.",
        "Confirm relay-satellite and backup ground-station coverage for telemetry; expect HF fades on sunlit paths.",
        "Hold, or move to a window where telemetry avoids sunlit HF paths.", "Hold: wide-area radio blackout."])


def seu(s: int | None, day: dict | None, name: str = "Avionics single-event upsets") -> dict:
    sevs, parts = [], []
    if s is not None:
        sevs.append([0, 1, 2, 3, 4, 4][s])
        parts.append(f"S{s} radiation storm level now")
    if day and day.get("s1_plus_prob") is not None:
        p = day["s1_plus_prob"]
        sevs.append(2 if p >= 50 else 1 if p >= 20 else 0)
        parts.append(f"NOAA S1+ odds {p:.0f}%")
    if not sevs:
        return _hz("seu", name, None, "Not assessed: no proton data or NOAA outlook for this date.")
    return _hz("seu", name, max(sevs), "; ".join(parts) + ".", [
        "No action.", "Monitor GOES protons through the count.",
        "Enable upset monitoring and voting on flight computers; have a recycle plan for avionics resets.",
        "Hold: radiation storm raises single-event upset rates in avionics and payload.",
        "Hold: severe radiation storm."])


def drag(ev: dict | None, name: str = "Insertion-orbit drag", hid: str = "drag") -> dict:
    if ev is None:
        return _hz(hid, name, None, "Beyond the forecast horizon.")
    return _hz(hid, name, ev["severity"],
               f"{ev['alt_km']:.0f} km: density {ev['density_ratio']:.2f}x quiet, ~{ev['altitude_loss_km']:.1f} km lost over "
               f"{ev['exposure_h']:.0f} h, {ev['track_error_24h_km']:.0f} km track error after 24 h (Kp max {ev['kp_max']:.1f}).", [
                   "No action.", "Refresh element sets on the normal schedule.",
                   "Request priority tracking and element sets every 6-8 h; start orbit raising early.",
                   "Choose a Launch COA below: slip, raise insertion or fly low-drag attitude.",
                   "Hold low-altitude deployment until drag subsides."])


def tracking(ev: dict | None) -> dict:
    h = drag(ev, "Initial orbit determination", "od")
    if ev is not None:
        h["detail"] = (f"Unmodeled drag puts the satellites ~{ev['track_error_24h_km']:.0f} km from predicted positions after 24 h, "
                       "making first acquisition and catalog custody harder.")
        h["action"] = ["No action.", "Normal acquisition plan.", "Widen ground-station search windows; request priority radar tracking.",
                       "Expect lost custody without frequent tracking; schedule radar passes every orbit.", "Expect lost custody."][ev["severity"]]
    return h


def charging(e: float | None, g: int | None) -> dict:
    sevs, parts = [], []
    if e is not None:
        sevs.append(3 if e >= 10 * ELECTRON_ALERT_PFU else 2 if e >= ELECTRON_ALERT_PFU else 0)
        parts.append(f">=2 MeV electrons {e:,.0f} pfu (alert {ELECTRON_ALERT_PFU:,.0f})")
    if g is not None:
        sevs.append([0, 0, 0, 2, 3, 3][g])
    if not sevs:
        return _hz("charging", "Spacecraft charging in transfer", None, "No electron data for this period.")
    return _hz("charging", "Spacecraft charging in transfer", max(sevs), ("; ".join(parts) or f"G{g} forecast; no electron data for this date") + ".", [
        "No action.", "Monitor.", "Delay non-essential commanding during transfer; staff anomaly response.",
        "Consider slipping: transfer orbits repeatedly cross the radiation belts while electron flux is high.",
        "Slip until electron flux drops."])


class _Wx:
    """Space weather knowable for one briefing: Kp series, observed GOES values and NOAA daily odds."""

    def __init__(self, series, env=None, days=(), f107=120.0, f107a=120.0):
        self.series, self.env, self.days, self.f107, self.f107a = series, env or {}, list(days), f107, f107a
        self.env_time = coa._dt(self.env["time"]) if self.env.get("time") else None

    def g(self, t: datetime, hours: float):
        w = coa.window(self.series, t, max(hours, 0.1))
        return (w["g"], w["kp_max"]) if w else (None, None)

    def observed(self, t: datetime, key: str):
        ok = self.env_time and abs((t - self.env_time).total_seconds()) <= OBSERVED_VALID_H * 3600
        return self.env.get(key) if ok else None

    def rs(self, t: datetime):
        x, p = self.observed(t, "xray_flux"), self.observed(t, "proton_pfu")
        return (r_scale(x) if x is not None else None), (s_scale(p) if p is not None else None)

    def day(self, t: datetime):
        return next((d for d in self.days if d["date"] == t.date().isoformat()), None)

    def drag(self, alt_km, bc, t, hours):
        return coa.evaluate(alt_km, bc, t, hours, self.series, self.f107, self.f107a) if alt_km else None


def _worst(hazards: list[dict]) -> int | None:
    sevs = [h["severity"] for h in hazards if h["severity"] is not None]
    return max(sevs) if sevs else None


def _phase(pid, name, start, t0, hours, hazards):
    hazards = [h for h in hazards if h]
    sev = _worst(hazards)
    top = max((h for h in hazards if h["severity"] is not None), key=lambda h: h["severity"], default=None)
    return {"id": pid, "name": name, "start": start.isoformat(), "end": (start + timedelta(hours=hours)).isoformat(),
            "t_plus_h": [round((start - t0).total_seconds() / 3600, 2), round((start - t0).total_seconds() / 3600 + hours, 2)],
            "severity": sev, "level": LEVELS[sev] if sev is not None else "NOT ASSESSED", "call": call(sev),
            "driver": top["name"] if top and sev else None, "action": top["action"] if top and sev else "No action.",
            "hazards": hazards}


def assess(wx: _Wx, t0: datetime, orbit: str, alt_km, bc, exposure_h, drag_relevant) -> dict:
    g, kp = wx.g(t0, 3)
    r, s = wx.rs(t0)
    day = wx.day(t0)
    plan = wx.drag(alt_km, bc, t0, exposure_h) if drag_relevant else None
    charge = orbit in CHARGING_ORBITS
    electrons = wx.observed(t0, "electron_pfu")
    criteria = [nav(g, kp, r), comms(g, r, day), seu(s, day)]
    if drag_relevant:
        criteria.append(drag(plan))
    if charge:
        criteria.append(charging(electrons, g))
    sev = _worst(criteria)

    def at(t, hours):
        gg, kk = wx.g(t, hours)
        rr, ss = wx.rs(t)
        return gg, kk, rr, ss, wx.day(t)

    sep = t0 + timedelta(hours=ASCENT_H)
    early = t0 + timedelta(hours=FIRST_CONTACT_H)
    late = t0 + timedelta(hours=exposure_h)
    g1, k1, r1, s1, d1 = at(sep, FIRST_CONTACT_H - ASCENT_H)
    g2, _, _, s2, d2 = at(early, exposure_h - FIRST_CONTACT_H)
    phases = [_phase("ascent", "Ascent", t0, t0, ASCENT_H, criteria[:3]),
              _phase("separation", "Separation & first contact", sep, t0, FIRST_CONTACT_H - ASCENT_H,
                     [comms(g1, r1, d1), tracking(plan) if drag_relevant else nav(g1, k1, r1)])]
    if drag_relevant:
        raising = wx.drag(alt_km, bc, late, RAISING_H)
        g3, _, _, s3, d3 = at(late, RAISING_H)
        phases += [_phase("early_orbit", "Early orbit & checkout", early, t0, exposure_h - FIRST_CONTACT_H,
                          [drag(plan), seu(s2, d2, "Payload single-event upsets")]),
                   _phase("raising", "Orbit raising", late, t0, RAISING_H,
                          [drag(raising, "Drag if raising slips 48 h", "drag_late"), seu(s3, d3, "Payload single-event upsets")])]
    else:
        phases.append(_phase("transfer", "Transfer & checkout", early, t0, exposure_h - FIRST_CONTACT_H,
                             [charging(wx.observed(early, "electron_pfu"), g2) if charge else None,
                              seu(s2, d2, "Payload single-event upsets")]))
    return {"call": call(sev), "severity": sev, "level": LEVELS[sev] if sev is not None else "NOT ASSESSED",
            "criteria": criteria, "phases": phases}


def _persistence(series: list[dict], cutoff: datetime, until: datetime) -> list[dict]:
    """Archive data up to `cutoff`, extended by holding the last 9 h of activity: what a forecaster knew then."""
    known = [r for r in series if coa._dt(r["time"]) <= cutoff]
    if not known:
        return []
    last = known[-3:]
    kp, ap = max(r["kp"] for r in last), mean(r["ap"] for r in last)
    out, t = list(known), coa._dt(known[-1]["time"])
    while t <= until:
        t += timedelta(hours=coa.STEP_H)
        out.append({**known[-1], "time": t.isoformat(), "kp": kp, "ap": ap, "kind": "persistence"})
    return out


def build(t0_iso: str, orbit: str, alt_km, bc, exposure_h, drag_relevant, series, env=None, days=(), f107=120.0, f107a=120.0,
          now: datetime | None = None, hindsight: bool = False) -> dict:
    t0 = coa._dt(t0_iso)
    wx = _Wx(series, env, days, f107, f107a)
    res = assess(wx, t0, orbit, alt_km, bc, exposure_h, drag_relevant)
    checkpoints = []
    for label, h, basis in CHECKPOINTS:
        t = t0 - timedelta(hours=h)
        if hindsight:
            known = _persistence(series, t, t0 + timedelta(hours=exposure_h + RAISING_H))
            ck = assess(_Wx(known, None, (), f107, f107a), t0, orbit, alt_km, bc, exposure_h, drag_relevant) if known else None
            status, basis = "hindsight", "Archived Kp up to this checkpoint, then persistence (last 9 h held constant)"
        else:
            ck, status = res, ("due" if now and t <= now else "projected")
        checkpoints.append({"label": label, "time": t.isoformat(), "basis": basis, "status": status,
                            "call": ck["call"] if ck else None, "severity": ck["severity"] if ck else None,
                            "driver": next((c["name"] for c in ck["criteria"] if ck["severity"] and c["severity"] == ck["severity"]), None) if ck else None})
    return {**res, "checkpoints": checkpoints, "note": NOTE}
