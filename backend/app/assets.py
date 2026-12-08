"""Mission asset catalog derived from public TLEs."""
import json
import math
import pathlib
from functools import lru_cache

from . import cola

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


def _epoch(line1: str) -> float:
    yy = int(line1[18:20])
    return (2000 + yy if yy < 57 else 1900 + yy) * 1000 + float(line1[20:32])


def catalog() -> tuple[dict, ...]:
    """Mission assets, using the CelesTrak active catalog's element sets when newer than the bundled ones."""
    cat = cola.cached_catalog()
    return _catalog(cat["fetched_at"] if cat else None)


@lru_cache(maxsize=1)
def _catalog(active_fetched_at: str | None) -> tuple[dict, ...]:
    raw = json.loads((DATA / "assets_tle.json").read_text())
    cat = cola.cached_catalog() if active_fetched_at else None
    index = {int(n): i for i, n in enumerate(cat["ids"])} if cat else {}
    out = []
    for a in raw["assets"]:
        a = {**a, "tle_source": f"bundled snapshot ({raw['fetched']})"}
        if a["norad_id"] in index:
            l1, l2 = cat["lines"][index[a["norad_id"]]]
            if _epoch(l1) >= _epoch(a["line1"]):
                a.update(line1=l1, line2=l2, tle_source=f"CelesTrak active catalog ({active_fetched_at})")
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
