"""Space Weather Impact Modeling API."""
import logging
import pathlib
import threading
import time
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import audit, chat, coa, cola, constellations, events, history, launches, missions, sources
from .assets import catalog
from .brief import llm_brief, llm_configured, template_brief
from .impacts import assess

REFRESH_S = 30 * 60
log = logging.getLogger(__name__)


def _refresh_feeds() -> None:
    """Keep cached feeds current with no browser open; each feed's own TTL decides whether it downloads."""
    while True:
        for job in (sources.live_env, launches.refresh, missions.board, history.refresh, constellations.refresh):
            try:
                job()
            except Exception:
                log.exception("background refresh failed: %s", job.__qualname__)
        time.sleep(REFRESH_S)


@asynccontextmanager
async def lifespan(_: FastAPI):
    if not sources.OFFLINE:
        threading.Thread(target=_refresh_feeds, name="feed-refresh", daemon=True).start()
    yield


app = FastAPI(title="Space Weather Impact Modeling", version="0.1.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


class WhatIf(BaseModel):
    kp: float = Field(ge=0, le=9)
    xray_flux: float | None = Field(default=None, ge=0)
    proton_pfu: float | None = Field(default=None, ge=0)
    electron_pfu: float | None = Field(default=None, ge=0)
    f107: float | None = Field(default=None, ge=50, le=400)


class Decision(BaseModel):
    mission_id: str
    decision: Literal["approve", "reject", "modify"]
    operator: str = Field(min_length=1, max_length=64)
    note: str = Field(default="", max_length=500)
    level: str = ""
    action: str = ""
    context: str = ""


class BriefRequest(BaseModel):
    mode: Literal["live", "replay", "whatif"] = "live"
    event_id: str | None = None
    index: int | None = None
    whatif: WhatIf | None = None


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=2000)


class ChatRequest(BaseModel):
    kind: Literal["satellite", "launch", "constellation"]
    target_id: str = Field(min_length=1, max_length=100)
    window_start: datetime | None = None
    window_end: datetime | None = None
    messages: list[ChatMessage] = Field(min_length=1, max_length=20)


def _whatif_env(w: WhatIf) -> dict:
    from .scales import kp_to_ap
    base = sources.live_env()
    return {
        **base, "time": datetime.now(timezone.utc).isoformat(), "kp": w.kp, "ap": kp_to_ap(w.kp),
        "xray_flux": w.xray_flux if w.xray_flux is not None else base["xray_flux"],
        "proton_pfu": w.proton_pfu if w.proton_pfu is not None else base["proton_pfu"],
        "electron_pfu": w.electron_pfu if w.electron_pfu is not None else base["electron_pfu"],
        "f107": w.f107 or base["f107"], "source": "What-if scenario (operator inputs)",
    }


@app.get("/api/health")
def health():
    return {"status": "ok", "offline": sources.OFFLINE, "llm": llm_configured()}


@app.get("/api/assets")
def assets():
    return list(catalog())


@app.get("/api/live")
def live():
    env = sources.live_env()
    a = assess(env, list(catalog()))
    out = sources.outlook(env["time"])
    forecast = None
    if out["peak_kp"] is not None:
        from .scales import kp_to_ap
        fenv = {**env, "time": out["peak_time"], "kp": out["peak_kp"], "ap": kp_to_ap(out["peak_kp"]),
                "source": "NOAA SWPC Kp forecast"}
        forecast = assess(fenv, list(catalog()))
    return {**a, "outlook": out, "forecast_peak": forecast, "kp_series": sources.kp_series(),
            "brief": template_brief(a, out)}


@app.post("/api/tle/refresh")
def refresh_tles():
    res = cola.refresh_tles()
    missions.invalidate()
    return res


@app.post("/api/whatif")
def whatif(w: WhatIf):
    a = assess(_whatif_env(w), list(catalog()))
    return {**a, "brief": template_brief(a)}


@app.get("/api/events")
def list_events():
    return events.list_events()


@app.get("/api/replay/{event_id}")
def replay(event_id: str):
    try:
        return events.timeline(event_id)
    except (FileNotFoundError, KeyError, ValueError) as e:
        raise HTTPException(404, f"unknown event: {e}")


@app.get("/api/replay/{event_id}/{index}")
def replay_step(event_id: str, index: int):
    try:
        a = events.assessment_at(event_id, index)
    except (FileNotFoundError, KeyError, ValueError) as e:
        raise HTTPException(404, f"unknown event: {e}")
    return {**a, "brief": template_brief(a)}


@app.post("/api/brief")
def brief(req: BriefRequest):
    if req.mode == "replay" and req.event_id is not None:
        a, out = events.assessment_at(req.event_id, req.index or 0), None
    elif req.mode == "whatif" and req.whatif:
        a, out = assess(_whatif_env(req.whatif), list(catalog())), None
    else:
        env = sources.live_env()
        a, out = assess(env, list(catalog())), sources.outlook(env["time"])
    return llm_brief(a, out)


@app.post("/api/chat")
def risk_chat(req: ChatRequest):
    if req.messages[-1].role != "user":
        raise HTTPException(422, "the last message must be the user's question")
    res = chat.answer(req.kind, req.target_id, [m.model_dump() for m in req.messages], req.window_start, req.window_end)
    if res is None:
        raise HTTPException(404, f"unknown {req.kind}: {req.target_id}")
    return res


@app.post("/api/decisions")
def decide(d: Decision):
    return audit.record(d.model_dump())


@app.get("/api/decisions")
def decisions():
    return audit.recent()


@app.get("/api/sources")
def source_status():
    history.refresh()
    return {"noaa": sources.source_health(), "launch": launches.source_health() + [history.source_health()] + cola.source_health()}


@app.get("/api/history/range")
def history_range():
    r = history.observed_range()
    return {"start": r[0] if r else None, "end": r[1] if r else None, "max_days": history.MAX_DAYS, "source": history.SOURCE}


@app.get("/api/alerts")
def noaa_alerts():
    return sources.alerts()


@app.get("/api/missions")
def mission_board():
    return missions.board()


@app.get("/api/constellations")
def constellation_board(start_h: float = Query(0, ge=0), end_h: float | None = Query(None, gt=0)):
    return constellations.board(start_h, end_h)


@app.get("/api/launches")
def launch_board():
    return coa.launch_board()


@app.get("/api/launches/{launch_id}/coa")
def launch_coa(launch_id: str, alt_km: float | None = Query(None, ge=150, le=2000),
               bc: float | None = Query(None, gt=0, le=0.2), exposure_h: float | None = Query(None, ge=3, le=240)):
    launch = next((l for l in launches.upcoming() if str(l["id"]) == launch_id), None)
    if launch is None:
        raise HTTPException(404, "unknown launch")
    res = coa.for_launch(launch, alt_km, bc, exposure_h)
    start = launch["window_start"] or launch["net"]
    if start:
        lo, hi = coa._dt(start) - timedelta(days=1), coa._dt(start) + timedelta(days=8)
        res["series"] = [r for r in coa.forecast_series() if lo <= coa._dt(r["time"]) <= hi]
    return res


@app.get("/api/coa/replay/{event_id}")
def replay_coa(event_id: str):
    try:
        return coa.replay_coas(event_id)
    except (FileNotFoundError, KeyError, TypeError):
        raise HTTPException(404, "event has no deployment to plan")


@app.get("/api/recent-objects")
def recent_objects():
    return coa.recent_object_risks()


_static = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "dist"
if _static.exists():
    app.mount("/", StaticFiles(directory=_static, html=True), name="ui")
