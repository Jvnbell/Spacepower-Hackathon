import pytest

from app.drag import along_track_error_km, drag_assessment
from app.events import timeline
from app.impacts import assess
from app.scales import flare_class, g_scale, kp_to_ap, r_scale, s_scale

LEO = {"norad_id": 1, "name": "LEO-1", "role": "sensor", "mission": "ISR / sensing", "regime": "LEO", "alt_km": 400.0, "bc": 0.01}
GEO = {"norad_id": 2, "name": "GEO-1", "role": "satcom", "mission": "SATCOM", "regime": "GEO", "alt_km": 35786.0, "bc": 0.01}


def env(**kw):
    base = {"time": "2024-05-10T18:00:00+00:00", "kp": 2.0, "ap": 7.0, "f107": 150.0, "f107a": 150.0,
            "xray_flux": 1e-7, "proton_pfu": 0.3, "electron_pfu": 100.0, "source": "test"}
    return {**base, **kw}


@pytest.mark.parametrize("kp,g", [(3.0, 0), (4.667, 1), (5.0, 1), (6.0, 2), (7.0, 3), (8.333, 4), (9.0, 5)])
def test_g_scale(kp, g):
    assert g_scale(kp) == g


def test_r_s_scales_and_flare_class():
    assert r_scale(5e-6) == 0 and r_scale(1e-5) == 1 and r_scale(1.5e-4) == 3 and r_scale(3e-3) == 5
    assert s_scale(5) == 0 and s_scale(10) == 1 and s_scale(2e4) == 4
    assert flare_class(2.3e-4) == "X2.3" and flare_class(5e-6) == "C5.0"


def test_kp_to_ap_table():
    assert kp_to_ap(0) == 0 and kp_to_ap(5.0) == 48 and kp_to_ap(9.0) == 400
    assert 48 < kp_to_ap(5.2) < 56


def test_storm_increases_density_and_track_error():
    quiet = drag_assessment(350, 150, 150, 7, 0.01, "2024-05-10T18:00")
    storm = drag_assessment(350, 150, 150, 300, 0.01, "2024-05-10T18:00")
    assert storm["density_ratio"] > 1.5 > quiet["density_ratio"]
    assert storm["track_error_24h_km"] > quiet["track_error_24h_km"]
    assert storm["lifetime_now_days"] < storm["lifetime_quiet_days"]


def test_along_track_error_grows_quadratically():
    e1, e2 = along_track_error_km(400, 100, 12), along_track_error_km(400, 100, 24)
    assert e2 == pytest.approx(4 * e1)


def test_quiet_conditions_are_nominal():
    a = assess(env(), [LEO, GEO])
    assert a["overall"]["level"] == "NOMINAL"


def test_extreme_storm_escalates_and_every_mission_has_action():
    a = assess(env(kp=9.0, ap=400.0, xray_flux=2e-4, proton_pfu=2e3, electron_pfu=2e4), [LEO, GEO])
    assert a["overall"]["level"] == "SEVERE"
    assert {m["id"] for m in a["missions"]} >= {"pnt", "hf", "satcom", "sensors", "orbit"}
    for m in a["missions"]:
        assert m["action"] and m["reasoning"] and m["inputs"]


def test_starlink_replay_flags_drag_before_deployment():
    t = timeline("starlink-2022")
    assert t["first_high_drag_flag"] is not None
    assert t["lead_hours_before_deploy"] > 0


def test_parse_27_day_outlook():
    from app.sources import parse_outlook27
    txt = ":Issued: 2026 Dec 07 0344 UTC\n#  Date  ...\n2026 Dec 07     135           8          3\n2026 Dec 09     130          12          4\n"
    rows = parse_outlook27(txt)
    assert rows == [{"date": "2026-12-07", "f107": 135.0, "ap": 8.0, "kp": 3.0},
                    {"date": "2026-12-09", "f107": 130.0, "ap": 12.0, "kp": 4.0}]


def test_gp_orbit_perigee_and_decay():
    from app.launches import gp_orbit
    o = gp_orbit({"MEAN_MOTION": 15.5, "ECCENTRICITY": 0.0005, "MEAN_MOTION_DOT": 0.0005})
    assert 390 < o["perigee_km"] < 430 and o["observed_decay_km_day"] > 0


def _series(kps, start="2030-01-01T00:00:00+00:00"):
    from datetime import datetime, timedelta
    t0 = datetime.fromisoformat(start)
    return [{"time": (t0 + timedelta(hours=3 * i)).isoformat(), "kp": k, "ap": kp_to_ap(k), "kind": "predicted", "f107": 150.0}
            for i, k in enumerate(kps)]


def test_coas_quiet_window_needs_no_change():
    from app.coa import build_coas
    r = build_coas("test", "2030-01-01T06:00:00Z", 300, 0.02, _series([2.0] * 80), 150, 150)
    assert r["status"] == "assessed" and r["recommended"] == "COA-1"
    assert r["plan"]["severity"] <= 1


def test_coas_storm_recommends_slip_or_raise():
    from app.coa import build_coas
    r = build_coas("test", "2030-01-01T06:00:00Z", 210, 0.02, _series([6.0] * 24 + [1.0] * 60), 150, 150)
    coas = {c["id"]: c for c in r["coas"]}
    assert r["plan"]["severity"] >= 3
    assert coas["COA-2"]["feasible"] and coas["COA-2"]["severity"] <= 1 and coas["COA-2"]["delay_h"] >= 48
    assert coas["COA-3"]["feasible"] and coas["COA-3"]["eval"]["alt_km"] > 210
    assert r["recommended"] in ("COA-2", "COA-3")


def test_coas_beyond_horizon():
    from app.coa import build_coas
    r = build_coas("test", "2031-01-01T00:00:00Z", 300, 0.02, _series([2.0] * 10), 150, 150)
    assert r["status"] == "beyond_horizon" and r["coas"] == []


def test_starlink_replay_coas():
    from app.coa import replay_coas
    r = replay_coas("starlink-2022")
    assert r["plan"]["severity"] >= 3
    assert r["recommended"] in ("COA-2", "COA-3")


def test_history_event_from_celestrak_csv():
    from app import events, history
    ev = history.build_event("sw-2003-10-28-7")
    assert len(ev["steps"]) == 56 and max(s["kp"] for s in ev["steps"]) >= 9.0
    tl = events.timeline("sw-2003-10-28-7")
    assert max(s["g"] for s in tl["steps"]) == 5


def test_history_rejects_predicted_and_bad_ids():
    import pytest
    from app import events, history
    with pytest.raises(KeyError):
        history.build_event("sw-2040-01-01-3")
    with pytest.raises(KeyError):
        history.build_event("sw-2003-10-28-99")
    with pytest.raises(KeyError):
        events.load("../../etc/passwd")


def test_tec_summary_and_l1_delay():
    from app.sources import summarize_tec
    geo = {"time_tag": "2026-12-07T16:45:00Z", "features": [
        {"geometry": {"coordinates": [10.0, 5.0]}, "properties": {"tec": 100.0, "quality_flag": 0}},
        {"geometry": {"coordinates": [20.0, 50.0]}, "properties": {"tec": 10.0, "quality_flag": 0}},
        {"geometry": {"coordinates": [30.0, 0.0]}, "properties": {"tec": 250.0, "quality_flag": 1}}]}
    t = summarize_tec(geo)
    assert t["max_tecu"] == 100.0 and t["max_lat"] == 5.0 and t["l1_delay_m"] == 16.2 and t["n_cells"] == 2
    assert summarize_tec({"features": []}) is None


def test_dst_class():
    from app.impacts import dst_class
    assert dst_class(-10) == "quiet" and dst_class(-120) == "intense storm" and dst_class(-300) == "super storm"


def test_llm_facts_only_active_missions_without_sources():
    from app.brief import llm_facts
    a = {"env": {}, "scales": {}, "overall": {}, "missions": [
        {"mission": "PNT", "level": "NOMINAL", "severity": 0, "impact": "", "action": "", "inputs": []},
        {"mission": "HF", "level": "WATCH", "severity": 1, "impact": "x", "action": "y",
         "inputs": [{"name": "Kp", "value": 5, "unit": "", "source": "NOAA"}]},
    ]}
    f = llm_facts(a)
    assert [m["mission"] for m in f["missions"]] == ["HF"]
    assert f["missions"][0]["inputs"] == [{"name": "Kp", "value": 5, "unit": ""}]
