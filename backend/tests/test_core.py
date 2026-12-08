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


# --- COLA / combined mission risk ---
from datetime import datetime, timezone

from sgp4.api import Satrec

from app import cola, missions

SOC = """NORAD_CAT_ID_1,OBJECT_NAME_1,DSE_1,NORAD_CAT_ID_2,OBJECT_NAME_2,DSE_2,TCA,TCA_RANGE,TCA_RELATIVE_SPEED,MAX_PROB,DILUTION
25544,ISS (ZARYA) [+],3.2,100882,CREW DRAGON 13 [+],3.2,2026-12-09 18:34:08.648,0.002,0.000,1.000E+00,0.000
20580,HST [+],2.1,55555,STARLINK-X [+],2.1,2026-12-11 04:36:00.000,0.300,12.000,7.000E-03,0.050
99999,OTHER [+],2.1,55556,DEB [-],2.1,2026-12-11 04:36:00.000,0.100,12.000,7.000E-03,0.050
"""


def _ap(r, p):
    return [{"range_km": r, "max_prob": p}]


def test_socrates_parse_keeps_only_tracked_objects():
    rows = cola.reduce_socrates(SOC, {25544, 20580})["rows"]
    assert len(rows) == 2 and {r["a"] for r in rows} == {25544, 20580}


def test_docked_objects_are_not_a_conjunction(monkeypatch):
    monkeypatch.setattr(cola, "socrates", lambda ids: {**cola.reduce_socrates(SOC, ids), "fetched_at": "2026-12-08T00:00:00+00:00"})
    now = datetime(2026, 12, 8, tzinfo=timezone.utc)
    iss = cola.for_object({"norad_id": 25544, "name": "ISS"}, {25544, 20580}, now)
    hst = cola.for_object({"norad_id": 20580, "name": "HST"}, {25544, 20580}, now)
    assert iss["label"] == "NONE" and hst["label"] == "HIGH"
    assert "STARLINK-X" in hst["summary"] and "0.3 km" in hst["summary"]


def test_cola_thresholds():
    assert cola.level_for([]) == 0
    assert cola.level_for(_ap(4.0, 1e-7)) == 1
    assert cola.level_for(_ap(0.5, 1e-7)) == 2
    assert cola.level_for(_ap(4.0, 1e-3)) == 2
    assert cola.level_for(_ap(0.5, 1e-3)) == 3
    assert cola.level_for(_ap(2.0, None)) == 2 and cola.level_for(_ap(0.5, None)) == 3


L1 = "1 25544U 98067A   26340.50000000  .00010000  00000-0  18000-3 0  9990"
L2 = "2 25544  51.6400 100.0000 0005000  90.0000 270.0000 15.50000000    10"
L2X = "2 99998  97.0000 100.0000 0005000  90.0000 270.0000 15.50000000    10"


def _cat(recs):
    sats = [Satrec.twoline2rv(a, b) for _, a, b in recs]
    import numpy as np
    return {"sats": sats, "names": [n for n, _, _ in recs], "ids": np.array([s.satnum for s in sats]),
            "perigee": np.array([400.0] * len(sats)), "apogee": np.array([420.0] * len(sats)), "fetched_at": "2026-12-06T00:00:00+00:00", "median_epoch_jd": 2461381.0}


def test_sgp4_fallback_finds_crossing_orbit_and_has_no_probability(monkeypatch):
    cat = _cat([("CROSSER", L1.replace("25544U", "99998U"), L2X)])
    monkeypatch.setattr(cola, "socrates", lambda ids: None)
    monkeypatch.setattr(cola, "active_catalog", lambda: cat)
    cola._screen_memo.clear()
    r = cola.for_object({"norad_id": 25544, "name": "ISS", "line1": L1, "line2": L2}, set(), datetime(2026, 12, 6, 12, tzinfo=timezone.utc))
    assert "SGP4" in r["method"] and r["approaches"] and r["approaches"][0]["max_prob"] is None
    assert r["approaches"][0]["other"] == "CROSSER" and r["level"] >= 1
    assert r["window_start"] < r["window_end"]


def test_no_data_is_not_assessed_never_none(monkeypatch):
    monkeypatch.setattr(cola, "socrates", lambda ids: None)
    monkeypatch.setattr(cola, "active_catalog", lambda: None)
    assert cola.for_object({"norad_id": 1, "name": "X", "line1": L1, "line2": L2}, set())["level"] is None
    assert cola.for_launch(400)["level"] is None and cola.for_launch(None)["level"] is None


def test_launch_crowding_is_capped_and_not_called_an_intersect(monkeypatch):
    import numpy as np
    monkeypatch.setattr(cola, "active_catalog", lambda: {"perigee": np.full(5000, 495.0), "apogee": np.full(5000, 505.0), "fetched_at": "2026-12-06T00:00:00+00:00"})
    r = cola.for_launch(500)
    assert r["label"] == "MEDIUM" and "No specific intersect" in r["summary"]
    assert cola.for_launch(900)["label"] == "NONE"


def test_combined_is_higher_of_two_and_says_why():
    hi, lo, na = missions._part(3, "x"), missions._part(1, "y"), missions._part(None, "z")
    c = missions.combine("satellite", "S", hi, lo)
    assert c["label"] == "HIGH" and "other objects" in c["why"]
    c = missions.combine("launch", "L", na, lo)
    assert c["label"] == "LOW" and "other objects could not be assessed" in c["why"]
    assert missions.combine("launch", "L", na, na)["label"] == "NOT ASSESSED"
    assert missions.combine("satellite", "S", missions._part(0, ""), missions._part(0, ""))["label"] == "NONE"


def test_bundled_launch_cache_keeps_its_real_age(tmp_path, monkeypatch):
    from app import cachemeta, launches
    monkeypatch.setattr(launches, "CACHE", tmp_path)
    monkeypatch.setattr(launches, "OFFLINE", True)
    (tmp_path / "ll2_upcoming.json").write_text('{"results": []}')
    launches._get("ll2_upcoming")
    assert launches._status["ll2_upcoming"] == "cache (stale)"
    cachemeta.mark(tmp_path, "ll2_upcoming")
    launches._get("ll2_upcoming")
    assert launches._status["ll2_upcoming"] == "cache (fresh)"


def test_assets_take_newer_elements_from_active_catalog(monkeypatch):
    import numpy as np
    from app import assets
    iss = next(a for a in assets._catalog(None) if a["norad_id"] == 25544)

    def with_epoch(epoch):
        cat = {"fetched_at": "2026-12-09T00:00:00+00:00", "ids": np.array([25544]),
               "lines": [(iss["line1"][:18] + epoch + iss["line1"][32:], iss["line2"])]}
        monkeypatch.setattr(assets.cola, "cached_catalog", lambda: cat)
        assets._catalog.cache_clear()
        return next(a for a in assets.catalog() if a["norad_id"] == 25544)

    try:
        newer = with_epoch("99365.00000000" if iss["line1"][18:20] >= "57" else "56365.00000000")
        assert newer["tle_source"].startswith("CelesTrak active catalog") and newer["line1"][18:32] != iss["line1"][18:32]
        older = with_epoch("57001.00000000")
        assert older["tle_source"].startswith("bundled snapshot") and older["line1"] == iss["line1"]
    finally:
        assets._catalog.cache_clear()


def test_go_no_go_thresholds():
    from app import launchbrief as lb
    assert [lb.call(s) for s in (0, 1, 2, 3, 4, None)] == ["GO", "GO", "CAUTION", "NO-GO", "NO-GO", None]
    assert lb.nav(0, 2.0, None)["call"] == "GO" and lb.nav(3, 7.0, None)["call"] == "CAUTION" and lb.nav(4, 8.0, None)["call"] == "NO-GO"
    assert lb.comms(0, 3, None)["call"] == "NO-GO"
    assert lb.comms(0, 0, {"r1_r2_prob": 40, "r3_plus_prob": 30})["call"] == "CAUTION"
    assert lb.seu(None, None)["call"] is None
    assert lb.seu(None, {"s1_plus_prob": 60})["call"] == "CAUTION" and lb.seu(3, None)["call"] == "NO-GO"
    assert lb.charging(15000, 0)["call"] == "NO-GO" and lb.charging(500, 1)["call"] == "GO"


def test_starlink_replay_brief_flips_to_no_go_before_launch():
    from app import coa
    b = coa.replay_coas("starlink-2022")["brief"]
    calls = {c["label"]: c["call"] for c in b["checkpoints"]}
    assert calls["L-24h"] == "GO" and calls["L-3h"] == "NO-GO"
    assert b["call"] == "NO-GO"
    phases = {p["id"]: p for p in b["phases"]}
    assert list(phases) == ["ascent", "separation", "early_orbit", "raising"]
    assert phases["early_orbit"]["call"] == "NO-GO" and phases["ascent"]["call"] == "GO"


def test_transfer_orbit_brief_covers_charging():
    from datetime import datetime, timedelta, timezone
    from app import launchbrief as lb
    t0 = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    series = [{"time": (t0 + timedelta(hours=h)).isoformat(), "kp": 3.0, "ap": 15.0, "kind": "predicted", "f107": 120}
              for h in range(-24, 24 * 8, 3)]
    env = {"time": t0.isoformat(), "xray_flux": 1e-6, "proton_pfu": 0.5, "electron_pfu": 12000.0}
    b = lb.build(t0.isoformat(), "GTO", None, 0.01, 72.0, False, series, env)
    assert [p["id"] for p in b["phases"]] == ["ascent", "separation", "transfer"]
    assert {c["id"] for c in b["criteria"]} == {"nav", "comms", "seu", "charging"}
    assert b["call"] == "NO-GO" and b["phases"][-1]["driver"] == "Spacecraft charging in transfer"


def test_tle_for_finds_catalog_object_and_misses_debris(monkeypatch):
    import numpy as np
    monkeypatch.setattr(cola, "cached_catalog", lambda: {"ids": np.array([111, 222]), "lines": [("a1", "a2"), ("b1", "b2")]})
    assert cola.tle_for(222) == ("b1", "b2")
    assert cola.tle_for(999) is None
    assert missions._other_tle(999) == {}
    assert missions._other_tle(111) == {"other_line1": "a1", "other_line2": "a2"}


def test_best_tle_uses_the_assets_choice_not_an_older_catalog_copy(monkeypatch):
    import numpy as np
    monkeypatch.setattr(cola, "cached_catalog", lambda: {"ids": np.array([25544]), "lines": [("old1", "old2")]})
    assert cola.best_tle({"norad_id": 25544, "line1": "new1", "line2": "new2"}) == ("new1", "new2")
    assert cola.best_tle({"norad_id": 25544, "line1": None}) == ("old1", "old2")


def test_constellation_grouping_and_pair_levels():
    from app import constellations as c
    assert c.REGISTRY[c.group_of("STARLINK-1234")][0] == "starlink"
    assert c.REGISTRY[c.group_of("KUIPER-00012")][0] == "kuiper"
    assert c.group_of("AMAZONAS 2") == c.OTHER
    assert c.pair_level(0, 0, 1) == 0
    assert c.pair_level(3, 0, 1) == 1
    assert c.pair_level(60, 0, 1) == 2
    assert c.pair_level(10, 5, 1) == 2
    assert c.pair_level(40, 10, 0.5) == 3


def test_constellation_summary_rates_cross_operator_pairs_only():
    import numpy as np
    from datetime import datetime, timezone
    from app import constellations as c
    names = ["STARLINK-1", "STARLINK-2", "KUIPER-1", "KUIPER-2", "SOMESAT"]
    rows = [[0, 1, 100, 0.2, 10]] * 30                       # Starlink-Starlink: counted apart
    rows += [[0, 2, 3600 * h, 0.5, 12] for h in range(20)]     # Starlink-Kuiper under 1 km, 20 in 24 h
    rows += [[3, 4, 7200, 2.0, 9]]                              # Kuiper-other payload
    rows = np.array(rows, float)
    g = np.array([c.group_of(n) for n in names])
    r = {"start": datetime(2026, 12, 8, tzinfo=timezone.utc), "hours": 24, "catalog_fetched_at": None,
         "rows": rows, "ga": g[rows[:, 0].astype(int)], "gb": g[rows[:, 1].astype(int)], "names": names,
         "ids": np.arange(5), "members": [2, 2] + [0] * (len(c.REGISTRY) - 2), "launched_this_year": [0] * len(c.REGISTRY)}
    out = {x["id"]: x for x in c.summarize(r)}
    assert out["starlink"]["label"] == "HIGH" and out["kuiper"]["label"] == "HIGH" and out["kuiper"]["intervention"]
    assert out["starlink"]["intra"] == {"approaches": 30, "close": 30}
    k = {p["id"]: p for p in out["kuiper"]["counterparts"]}
    assert k["starlink"]["close"] == 20 and k["other"]["approaches"] == 1
    assert c.summarize(r, 0, 6)[0]["counterparts"][0]["close"] == 6


def test_maneuver_recommendation_picks_the_side_that_can_move():
    from app import maneuver as mv
    hst = mv.own({"norad_id": 20580, "name": "HST", "role": "sensor"})
    jpss = mv.own({"norad_id": 43013, "name": "NOAA 20", "role": "sensor"})
    assert mv.split_name("COSMOS 2251 DEB [-]") == ("COSMOS 2251 DEB", "-")
    assert mv.recommend(hst, mv.other("STARLINK-35253", "+"))["mover"] == "other"
    assert mv.recommend(jpss, mv.other("SL-16 R/B", "-"))["mover"] == "own"
    assert mv.recommend(jpss, mv.other("ONEWEB-0012", "+"))["mover"] == "coordinate"
    assert mv.recommend(hst, mv.other("NOAA 17", "-"))["mover"] == "none"
    assert mv.recommend(hst, mv.other("YAOGAN-3", "+"))["mover"] == "ask"
    assert mv.other("SOMESAT", None, in_active_catalog=True)["kind"] == "satellite"
