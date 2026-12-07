"""Build the NRLMSIS 2.1 density lookup table used by the API server's drag model.

The server has no Python at runtime: it interpolates this table. Rebuild with

    pip install pymsis numpy          # pymsis wraps the official NRL Fortran code
    python artifacts/api-server/scripts/generate_nrlmsis_table.py

Each cell is the mean total mass density (kg/m^3) at one altitude for one set of
drivers (daily F10.7, 81-day mean F10.7, ap), averaged over:
  - local time: 8 longitudes, 45 deg apart, at 12:00 UT
  - latitude: -60, -30, 0, 30, 60 deg, equal weight (a mid-inclination LEO orbit)
  - season: day-of-year 80, 172, 266, 355 (equinoxes and solstices)
The ap value is held constant across all seven MSIS ap inputs (daily, current
3-hour and the 57-hour history), i.e. a sustained level.

It also writes check points: random off-grid inputs with directly computed
densities, which the TypeScript unit tests compare against the interpolation.
"""
import json
import pathlib

import numpy as np
from pymsis import msis

OUT = pathlib.Path(__file__).resolve().parents[1] / "src" / "data"
ALTS = list(range(120, 300, 10)) + list(range(300, 600, 20)) + list(range(600, 1001, 50))
F107 = [65, 80, 100, 125, 150, 175, 200, 225, 250, 275, 300]
F81 = [65, 80, 100, 125, 150, 175, 200, 250]
AP = [0, 2, 4, 7, 12, 18, 27, 39, 56, 80, 111, 154, 207, 236, 268, 300, 350, 400]
LONS = np.arange(0.0, 360.0, 45.0)
LATS = np.array([-60.0, -30.0, 0.0, 30.0, 60.0])
DATES = np.array(["2022-03-21T12:00", "2022-06-21T12:00", "2022-09-23T12:00", "2022-12-21T12:00"], dtype="datetime64[m]")


def mean_density(alts, f107, f81, ap):
    n = len(DATES)
    out = msis.run(DATES, LONS, LATS, alts, f107s=[f107] * n, f107as=[f81] * n, aps=[[ap] * 7] * n, version=2.1)
    rho = out[..., msis.Variable.MASS_DENSITY]  # (date, lon, lat, alt)
    return np.nanmean(rho, axis=(0, 1, 2))


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    log_rho = np.zeros((len(ALTS), len(F107), len(F81), len(AP)))
    for i, f in enumerate(F107):
        for j, fa in enumerate(F81):
            for k, a in enumerate(AP):
                log_rho[:, i, j, k] = np.log10(mean_density(ALTS, f, fa, a))
    table = {
        "model": "NRLMSIS 2.1 (pymsis, official NRL Fortran)",
        "averaging": "8 local times (longitudes at 12 UT) x latitudes -60..60 x 4 seasons; ap held constant over the 57 h history",
        "units": "log10(kg/m^3) x 10000, integer; index order alt, f107, f81, ap",
        "alt": ALTS, "f107": F107, "f81": F81, "ap": AP,
        "logRho": [int(round(v * 10000)) for v in log_rho.ravel()],
    }
    (OUT / "nrlmsis21-table.json").write_text(json.dumps(table, separators=(",", ":")))

    rng = np.random.default_rng(21)
    checks = []
    for _ in range(40):
        alt = float(round(rng.uniform(150, 950), 1))
        f = float(round(rng.uniform(70, 280), 1))
        fa = float(round(rng.uniform(70, 240), 1))
        a = float(round(rng.uniform(0, 350), 1))
        checks.append({"alt": alt, "f107": f, "f81": fa, "ap": a, "rho": float(mean_density([alt], f, fa, a)[0])})
    (OUT / "nrlmsis21-checks.json").write_text(json.dumps(checks, indent=1))
    print(f"wrote {log_rho.size} cells and {len(checks)} check points to {OUT}")


if __name__ == "__main__":
    main()
