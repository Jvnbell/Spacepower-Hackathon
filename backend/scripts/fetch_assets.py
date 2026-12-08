"""Fetch current public TLEs for the demo mission asset catalog."""
import json
import pathlib
import time
import urllib.request

OUT = pathlib.Path(__file__).resolve().parents[1] / "data" / "assets_tle.json"
SOURCES = [
    "https://celestrak.org/NORAD/elements/gp.php?CATNR={id}&FORMAT=tle",
    "https://tle.ivanstanojevic.me/api/tle/{id}",
]
CATALOG = {
    25544: "crewed", 20580: "sensor", 43013: "sensor", 54234: "sensor", 49260: "sensor",
    41866: "sensor", 51850: "sensor",
    43873: "navigation", 44506: "navigation", 45854: "navigation", 46826: "navigation",
    48859: "navigation", 36585: "navigation",
    32258: "satcom", 34713: "satcom", 36108: "satcom", 38093: "satcom", 41622: "satcom", 36868: "satcom",
}


def fetch(norad_id: int) -> dict | None:
    for url in SOURCES:
        try:
            with urllib.request.urlopen(url.format(id=norad_id), timeout=10) as r:
                body = r.read().decode()
        except Exception:
            continue
        if body.lstrip().startswith("{"):
            d = json.loads(body)
            return {"name": d["name"], "line1": d["line1"], "line2": d["line2"], "source": url.split("/")[2]}
        lines = [ln.strip() for ln in body.splitlines() if ln.strip()]
        if len(lines) >= 3:
            return {"name": lines[0], "line1": lines[1], "line2": lines[2], "source": url.split("/")[2]}
    return None


def main() -> None:
    assets = []
    for norad_id, role in CATALOG.items():
        tle = fetch(norad_id)
        print(norad_id, tle["name"] if tle else "FAILED", flush=True)
        if tle:
            assets.append({"norad_id": norad_id, "role": role, **tle})
        time.sleep(0.3)
    OUT.write_text(json.dumps({"fetched": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "assets": assets}, indent=1))


if __name__ == "__main__":
    main()
