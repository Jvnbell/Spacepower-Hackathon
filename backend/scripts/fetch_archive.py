"""Fetch archived geomagnetic and solar flux indices (GFZ Potsdam) for replay events."""
import json
import pathlib
import urllib.request
from datetime import datetime, timedelta

GFZ = "https://kp.gfz-potsdam.de/app/json/?start={s}T00:00:00Z&end={e}T23:59:59Z&index={i}"
OUT = pathlib.Path(__file__).resolve().parents[1] / "data" / "events"

EVENTS = {
    "starlink-2022": {
        "title": "Starlink Group 4-7 loss (Feb 2022)",
        "start": "2022-02-01", "end": "2022-02-12",
        "summary": "49 Starlink satellites deployed at ~210 km on 3 Feb 2022 met a minor (G1) "
                   "geomagnetic storm. SpaceX reported drag up to 50% higher than previous launches; "
                   "up to 40 satellites re-entered.",
        "annotations": [
            {"time": "2022-02-03T18:13:00Z", "label": "Falcon 9 launch, Starlink Group 4-7"},
            {"time": "2022-02-04T00:00:00Z", "label": "Satellites in ~210 km deployment orbit"},
        ],
        "deployment_asset": {
            "norad_id": 0, "name": "Starlink Group 4-7 (deployment orbit)", "role": "deployment",
            "alt_km": 210.0, "inc_deg": 53.2, "bc": 0.02, "deploy_time": "2022-02-03T18:13:00Z",
        },
        "sources": [
            "GFZ Potsdam Kp/ap/F10.7 (kp.gfz-potsdam.de)",
            "SpaceX update, 8 Feb 2022: 'Geomagnetic storm and recently deployed Starlink satellites'",
        ],
    },
    "gannon-2024": {
        "title": "Gannon storm (May 2024, G5)",
        "start": "2024-05-08", "end": "2024-05-14",
        "summary": "First G5 (extreme) geomagnetic storm since 2003. Widespread GNSS degradation and "
                   "large LEO drag increases; mass satellite manoeuvres were reported.",
        "annotations": [
            {"time": "2024-05-10T17:00:00Z", "label": "CME arrival, storm onset"},
        ],
        "deployment_asset": None,
        "sources": ["GFZ Potsdam Kp/ap/F10.7 (kp.gfz-potsdam.de)"],
    },
}


def gfz(start: str, end: str, index: str) -> dict:
    with urllib.request.urlopen(GFZ.format(s=start, e=end, i=index), timeout=60) as r:
        d = json.load(r)
    return dict(zip(d["datetime"], d[index]))


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for eid, ev in EVENTS.items():
        kp = gfz(ev["start"], ev["end"], "Kp")
        ap = gfz(ev["start"], ev["end"], "ap")
        f_start = (datetime.fromisoformat(ev["start"]) - timedelta(days=90)).date().isoformat()
        fobs = gfz(f_start, ev["end"], "Fobs")
        steps = []
        for t in sorted(kp):
            day = t[:10]
            prior = [v for d, v in fobs.items() if d[:10] <= day and v is not None and v > 0][-81:]
            steps.append({
                "time": t, "kp": kp[t], "ap": ap.get(t),
                "f107": next((v for d, v in fobs.items() if d[:10] == day), prior[-1]),
                "f107a": round(sum(prior) / len(prior), 1),
            })
        (OUT / f"{eid}.json").write_text(json.dumps({"id": eid, **ev, "steps": steps}, indent=1))
        print(eid, len(steps), "steps")


if __name__ == "__main__":
    main()
