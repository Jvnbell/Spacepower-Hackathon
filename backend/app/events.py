"""Historical event replay from archived indices."""
import json
import re
import pathlib
from datetime import datetime
from functools import lru_cache
from statistics import mean

from . import history
from .assets import with_extra
from .impacts import assess
from .scales import kp_to_ap

EVENTS = pathlib.Path(__file__).resolve().parents[1] / "data" / "events"


@lru_cache(maxsize=None)
def load(event_id: str) -> dict:
    if event_id.startswith(history.PREFIX):
        return history.build_event(event_id)
    if not re.fullmatch(r"[a-z0-9-]+", event_id):
        raise KeyError(event_id)
    return json.loads((EVENTS / f"{event_id}.json").read_text())


def list_events() -> list[dict]:
    return [{k: e[k] for k in ("id", "title", "start", "end", "summary")}
            for e in (load(p.stem) for p in sorted(EVENTS.glob("*.json")))] + history.presets()


def env_at(ev: dict, i: int) -> dict:
    steps = ev["steps"]
    s = steps[i]
    aps = [st["ap"] if st["ap"] is not None else kp_to_ap(st["kp"]) for st in steps[max(0, i - 2): i + 1]]
    return {
        "time": s["time"].replace("Z", "+00:00"), "kp": s["kp"], "ap": mean(aps),
        "f107": s["f107"], "f107a": s["f107a"], "xray_flux": None, "proton_pfu": None, "electron_pfu": None,
        "sw_speed": None, "sw_density": None, "bz": None, "source": f"Archive replay: {ev['sources'][0]}",
    }


@lru_cache(maxsize=None)
def timeline(event_id: str) -> dict:
    ev = load(event_id)
    dep = ev.get("deployment_asset")
    assets = with_extra(dep)
    steps, first_flag = [], None
    for i, st in enumerate(ev["steps"]):
        a = assess(env_at(ev, i), assets)
        dep_row = next((x for x in a["assets"] if dep and x["norad_id"] == dep["norad_id"]), None)
        orbit_m = next((m for m in a["missions"] if m["id"] == "orbit"), None)
        steps.append({
            "time": st["time"], "kp": st["kp"], "g": a["scales"]["G"], "overall": a["overall"]["severity"],
            "missions": {m["id"]: m["severity"] for m in a["missions"]},
            "deployment": dep_row["drag"] if dep_row else None,
            "orbit_severity": orbit_m["severity"] if orbit_m else 0,
        })
        if dep and first_flag is None and dep_row and dep_row["drag"]["severity"] >= 3:
            first_flag = st["time"]
    lead = None
    if dep and first_flag:
        lead = (datetime.fromisoformat(dep["deploy_time"].replace("Z", "+00:00"))
                - datetime.fromisoformat(first_flag.replace("Z", "+00:00"))).total_seconds() / 3600
    return {
        **{k: ev[k] for k in ("id", "title", "summary", "annotations", "sources", "deployment_asset")},
        "steps": steps, "first_high_drag_flag": first_flag, "lead_hours_before_deploy": lead,
    }


def assessment_at(event_id: str, i: int) -> dict:
    ev = load(event_id)
    i = max(0, min(i, len(ev["steps"]) - 1))
    return {"index": i, **assess(env_at(ev, i), with_extra(ev.get("deployment_asset")))}
