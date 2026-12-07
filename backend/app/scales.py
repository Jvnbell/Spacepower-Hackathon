"""NOAA Space Weather Scales (https://www.swpc.noaa.gov/noaa-scales-explanation)."""
from bisect import bisect_right

KP_TO_AP = [
    (0.0, 0), (0.333, 2), (0.667, 3), (1.0, 4), (1.333, 5), (1.667, 6), (2.0, 7), (2.333, 9),
    (2.667, 12), (3.0, 15), (3.333, 18), (3.667, 22), (4.0, 27), (4.333, 32), (4.667, 39),
    (5.0, 48), (5.333, 56), (5.667, 67), (6.0, 80), (6.333, 94), (6.667, 111), (7.0, 132),
    (7.333, 154), (7.667, 179), (8.0, 207), (8.333, 236), (8.667, 300), (9.0, 400),
]

R_THRESHOLDS = [1e-5, 5e-5, 1e-4, 1e-3, 2e-3]  # GOES 0.1-0.8 nm X-ray flux, W/m^2 (M1, M5, X1, X10, X20)
S_THRESHOLDS = [1e1, 1e2, 1e3, 1e4, 1e5]  # GOES >=10 MeV integral proton flux, pfu
ELECTRON_ALERT_PFU = 1000.0  # GOES >=2 MeV electron alert threshold, pfu

SCALE_TEXT = {
    0: "none", 1: "minor", 2: "moderate", 3: "strong", 4: "severe", 5: "extreme",
}


def kp_to_ap(kp: float) -> float:
    kp = max(0.0, min(9.0, kp))
    xs = [k for k, _ in KP_TO_AP]
    i = bisect_right(xs, kp) - 1
    if i >= len(KP_TO_AP) - 1:
        return float(KP_TO_AP[-1][1])
    (k0, a0), (k1, a1) = KP_TO_AP[i], KP_TO_AP[i + 1]
    return a0 + (a1 - a0) * (kp - k0) / (k1 - k0)


def g_scale(kp: float) -> int:
    return 0 if kp < 4.5 else min(5, int(round(kp)) - 4)


def r_scale(xray_flux: float) -> int:
    return bisect_right(R_THRESHOLDS, xray_flux)


def s_scale(proton_pfu: float) -> int:
    return bisect_right(S_THRESHOLDS, proton_pfu)


def flare_class(xray_flux: float) -> str:
    for letter, base in (("X", 1e-4), ("M", 1e-5), ("C", 1e-6), ("B", 1e-7)):
        if xray_flux >= base:
            return f"{letter}{xray_flux / base:.1f}"
    return f"A{xray_flux / 1e-8:.1f}"
