"""Mission asset catalog derived from public TLEs."""
import json
import math
import pathlib
from functools import lru_cache

DATA = pathlib.Path(__file__).resolve().parents[1] / "data"
MU = 3.986004418e14
R_EARTH_KM = 6378.137

ROLE_MISSION = {
    "navigation": "PNT",
    "satcom": "SATCOM",
    "sensor": "ISR / sensing",
    "crewed": "Human spaceflight",
    "deployment": "Launch & deployment",
}
DEFAULT_BC = {"crewed": 0.0085, "sensor": 0.01, "navigation": 0.01, "satcom": 0.01, "deployment": 0.02}


def _orbit(line2: str) -> dict:
    inc = float(line2[8:16])
    ecc = float("0." + line2[26:33].strip())
    n = float(line2[52:63]) * 2 * math.pi / 86400
    a_km = (MU / n**2) ** (1 / 3) / 1e3
    return {
        "inc_deg": inc,
        "perigee_km": round(a_km * (1 - ecc) - R_EARTH_KM, 1),
        "apogee_km": round(a_km * (1 + ecc) - R_EARTH_KM, 1),
    }


def orbit_regime(perigee_km: float) -> str:
    if perigee_km < 2000:
        return "LEO"
    if perigee_km < 30000:
        return "MEO"
    return "GEO"


@lru_cache(maxsize=1)
def catalog() -> tuple[dict, ...]:
    raw = json.loads((DATA / "assets_tle.json").read_text())
    out = []
    for a in raw["assets"]:
        o = _orbit(a["line2"])
        out.append({
            **a, **o,
            "alt_km": o["perigee_km"],
            "regime": orbit_regime(o["perigee_km"]),
            "mission": ROLE_MISSION[a["role"]],
            "bc": a.get("bc", DEFAULT_BC[a["role"]]),
        })
    return tuple(out)


def with_extra(extra: dict | None) -> list[dict]:
    assets = list(catalog())
    if extra:
        assets.append({
            **extra, "line1": None, "line2": None, "perigee_km": extra["alt_km"], "apogee_km": extra["alt_km"],
            "regime": "LEO", "mission": ROLE_MISSION[extra["role"]],
        })
    return assets
