"""Thermospheric drag and orbit-prediction error from NRLMSIS 2.1 (pymsis)."""
from functools import lru_cache
import math

import numpy as np
from pymsis import msis

MU = 3.986004418e14
R_EARTH = 6378137.0
QUIET_AP = 7.0  # Kp 2, typical quiet conditions
REENTRY_ALT_KM = 150.0

_LONS = np.arange(0, 360, 45)
_LATS = np.array([-45.0, 0.0, 45.0])


@lru_cache(maxsize=4096)
def orbit_avg_density(alt_km: float, f107: float, f107a: float, ap: float, date: str = "2022-02-04T12:00") -> float:
    """Mean total mass density (kg/m^3) over a lat/lon grid, a proxy for an orbit average."""
    out = msis.run(
        np.datetime64(date), _LONS, _LATS, [alt_km],
        f107s=[f107], f107as=[f107a], aps=[[ap] * 7], version=2.1,
    )
    return float(np.nanmean(out[..., msis.Variable.MASS_DENSITY]))


def decay_rate_m_per_day(alt_km: float, rho: float, bc: float) -> float:
    """Circular-orbit semi-major-axis decay rate; bc = Cd*A/m in m^2/kg."""
    a = R_EARTH + alt_km * 1e3
    return rho * bc * math.sqrt(MU * a) * 86400.0


def along_track_error_km(alt_km: float, extra_decay_m_per_day: float, hours: float) -> float:
    """Along-track error from unmodeled decay: ds = 3/4 * n * da_dot * t^2."""
    a = R_EARTH + alt_km * 1e3
    n = math.sqrt(MU / a**3)
    t = hours * 3600.0
    return 0.75 * n * (extra_decay_m_per_day / 86400.0) * t**2 / 1e3


def lifetime_days(alt_km: float, f107: float, f107a: float, ap: float, bc: float, date: str, cap_days: float = 3650.0) -> float:
    """Days until the orbit decays to REENTRY_ALT_KM under constant conditions."""
    if alt_km <= REENTRY_ALT_KM:
        return 0.0
    days, h, step = 0.0, alt_km, 2.0
    while h > REENTRY_ALT_KM:
        rho = orbit_avg_density(round(h, 0), f107, f107a, ap, date)
        rate_km = decay_rate_m_per_day(h, rho, bc) / 1e3
        if rate_km <= 0:
            return cap_days
        days += min(step, h - REENTRY_ALT_KM) / rate_km
        h -= step
        if days > cap_days:
            return cap_days
    return days


def drag_assessment(alt_km: float, f107: float, f107a: float, ap: float, bc: float, date: str) -> dict:
    rho_q = orbit_avg_density(round(alt_km, 0), f107, f107a, QUIET_AP, date)
    rho_s = orbit_avg_density(round(alt_km, 0), f107, f107a, ap, date)
    dq = decay_rate_m_per_day(alt_km, rho_q, bc)
    ds = decay_rate_m_per_day(alt_km, rho_s, bc)
    result = {
        "alt_km": round(alt_km, 1),
        "density_quiet": rho_q,
        "density_now": rho_s,
        "density_ratio": rho_s / rho_q,
        "decay_quiet_m_per_day": dq,
        "decay_now_m_per_day": ds,
        "track_error_24h_km": along_track_error_km(alt_km, abs(ds - dq), 24),
        "track_error_72h_km": along_track_error_km(alt_km, abs(ds - dq), 72),
    }
    if alt_km < 400:
        result["lifetime_quiet_days"] = lifetime_days(alt_km, f107, f107a, QUIET_AP, bc, date)
        result["lifetime_now_days"] = lifetime_days(alt_km, f107, f107a, ap, bc, date)
    return result
