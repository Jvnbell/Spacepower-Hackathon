from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app import chat
from app.main import app

T0 = datetime(2026, 12, 9, tzinfo=timezone.utc)


def series(ap: float, kp: float, hours: int = 24) -> list[dict]:
    return [{"time": (T0 + timedelta(hours=h)).isoformat(), "kp": kp, "ap": ap, "kind": "predicted"} for h in range(0, hours, 3)]


def test_forecast_in_window_peak_and_coverage():
    s = series(7, 2.0)
    s[3] = {**s[3], "kp": 6.0, "ap": 80}
    f = chat.forecast_in_window(s, T0, T0 + timedelta(hours=12))
    assert f["covered"] and f["peak_kp"] == 6.0 and f["peak_noaa_g_scale"] == 2 and f["hours_covered"] == 12
    assert not chat.forecast_in_window(s, T0 + timedelta(days=5), T0 + timedelta(days=6))["covered"]


def test_storm_orbit_impact_exceeds_quiet_baseline():
    end = T0 + timedelta(hours=24)
    quiet = chat.orbit_impact(400, 0.01, T0, end, series(7, 2.0), 150, 150)
    storm = chat.orbit_impact(400, 0.01, T0, end, series(207, 7.0), 150, 150)
    assert abs(quiet["altitude_loss_caused_by_forecast_space_weather_m"]) < 1
    assert storm["altitude_loss_caused_by_forecast_space_weather_m"] > 10 * max(quiet["altitude_loss_if_space_weather_quiet_m"] * 0.01, 1)
    assert storm["along_track_shift_caused_by_space_weather_km"] > quiet["along_track_shift_caused_by_space_weather_km"]
    assert storm["hours_with_forecast"] == 24
    assert not chat.orbit_impact(20200, 0.01, T0, end, series(207, 7.0), 150, 150)["applies"]


FACTS = {
    "selected": {"kind": "satellite", "id": "sat:1", "name": "TESTSAT"},
    "time_frame": {"start": "2026-12-09T00:00Z", "end": "2026-12-10T00:00Z", "hours": 24.0},
    "combined_risk_in_time_frame": {"rating": "LOW", "why": "One distant approach.", "what_to_do": "Monitor."},
    "orbit_impact_from_space_weather_in_time_frame": {
        "applies": True, "assessed": True, "altitude_km": 400.0, "hours_in_time_frame": 24.0, "hours_with_forecast": 24.0,
        "total_altitude_loss_all_drag_m": 120.0, "altitude_loss_if_space_weather_quiet_m": 80.0, "altitude_loss_caused_by_forecast_space_weather_m": 40.0,
        "extra_altitude_loss_percent_vs_quiet": 50.0, "along_track_shift_caused_by_space_weather_km": 2.5, "peak_density_vs_quiet": 2.0},
}


def test_rules_answer_orbit_question_is_grounded():
    a = chat.rules_answer("Over the selected time frame, what is the total impact to this satellite's orbit due to forecasted space weather?", FACTS)
    assert "120 m" in a and "80 m" in a and "+40 m (+50%)" in a and "2.50 km" in a
    assert "risk LOW" in chat.rules_answer("Summarize", FACTS)


def test_chat_endpoint(monkeypatch):
    client = TestClient(app)
    monkeypatch.setattr(chat, "facts_for", lambda kind, tid, start=None, end=None: FACTS if tid == "sat:1" else None)
    monkeypatch.delenv("LLM_BASE_URL", raising=False)
    body = {"kind": "satellite", "target_id": "sat:1", "messages": [{"role": "user", "content": "How much altitude will it lose?"}]}
    r = client.post("/api/chat", json=body)
    assert r.status_code == 200 and r.json()["generator"] == "rules engine" and "120 m" in r.json()["text"]
    assert client.post("/api/chat", json={**body, "target_id": "sat:2"}).status_code == 404
    assert client.post("/api/chat", json={**body, "messages": [{"role": "assistant", "content": "hi"}]}).status_code == 422
    monkeypatch.setenv("LLM_BASE_URL", "http://127.0.0.1:9/v1")
    r = client.post("/api/chat", json=body)
    assert r.json()["generator"] == "rules engine (LLM unavailable)" and "120 m" in r.json()["text"]


def test_llm_answer_without_space_weather_share_uses_rules(monkeypatch):
    monkeypatch.setattr(chat, "facts_for", lambda kind, tid, start=None, end=None: FACTS)
    monkeypatch.setattr(chat, "llm_configured", lambda: True)
    monkeypatch.setenv("LLM_MODEL", "tiny")
    q = [{"role": "user", "content": "What is the impact to this satellite's orbit?"}]
    monkeypatch.setattr(chat, "chat_completion", lambda m, n: {"message": {"content": "Space weather costs it 120 m."}})
    a = chat.answer("satellite", "sat:1", q)
    assert a["generator"].startswith("rules engine (tiny") and "+40 m" in a["text"] and "costs it" not in a["text"]
    monkeypatch.setattr(chat, "chat_completion", lambda m, n: {"message": {"content": "Space weather adds 40 m of the 120 m loss."}})
    a = chat.answer("satellite", "sat:1", q)
    assert a["generator"] == "tiny" and a["text"].startswith("Space weather adds")


def test_llm_constellation_answer_must_name_top_ranked(monkeypatch):
    facts = {"selected": {"kind": "constellation", "id": "starlink", "name": "Starlink"},
             "constellation_risk_in_time_frame": {"rating": "HIGH", "summary": "s", "what_to_do": "w"},
             "other_constellations_ranked_by_risk": [
                 {"name": "Planet (Flock, SkySat)", "operator": "Planet Labs", "approaches": 300, "close": 20, "close_per_day": 40.0, "closest_km": 0.2, "label": "HIGH"},
                 {"name": "HawkEye 360", "operator": "HawkEye", "approaches": 100, "close": 10, "close_per_day": 20.0, "closest_km": 0.3, "label": "HIGH"}]}
    monkeypatch.setattr(chat, "facts_for", lambda kind, tid, start=None, end=None: facts)
    monkeypatch.setattr(chat, "llm_configured", lambda: True)
    q = [{"role": "user", "content": "Which other constellation poses the most risk?"}]
    monkeypatch.setattr(chat, "chat_completion", lambda m, n: {"message": {"content": "HawkEye 360 is the highest risk."}})
    a = chat.answer("constellation", "starlink", q)
    assert a["generator"].startswith("rules engine") and "Planet (Flock, SkySat)" in a["text"] and "40.0/day" in a["text"]
    monkeypatch.setattr(chat, "chat_completion", lambda m, n: {"message": {"content": "Planet (Flock, SkySat) is rated HIGH."}})
    assert not chat.answer("constellation", "starlink", q)["generator"].startswith("rules engine")
