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
