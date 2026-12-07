// Thermospheric density for drag screening from NRLMSIS 2.1, the Naval Research
// Laboratory's standard empirical atmosphere model.
//
// The server does not run MSIS itself: scripts/generate_nrlmsis_table.py runs the
// official NRL code (pymsis) offline and writes a table of orbit-averaged density
// over altitude × daily F10.7 × 81-day F10.7 × ap. Here the table is interpolated
// (log-density, multilinear). Averaging over local time, latitude (±60°) and season
// makes this a global orbit-mean density, not a precision orbit-determination density.

import table from "../data/nrlmsis21-table.json";

const R_EARTH = 6378.137; // km
const MU = 398600.4418; // km^3/s^2

type Table = { alt: number[]; f107: number[]; f81: number[]; ap: number[]; logRho: number[] };
const T = table as Table;
const NA = T.alt.length, NF = T.f107.length, NF81 = T.f81.length, NAP = T.ap.length;

export const MSIS_LABEL = "NRLMSIS 2.1";
export const MSIS_BOUNDS = {
  altKm: [T.alt[0]!, T.alt[NA - 1]!], f107: [T.f107[0]!, T.f107[NF - 1]!],
  f81: [T.f81[0]!, T.f81[NF81 - 1]!], ap: [T.ap[0]!, T.ap[NAP - 1]!],
} as const;

/** Bracketing index and weight on a sorted axis; values outside the axis are clamped to its ends. */
function locate(axis: number[], v: number): [number, number] {
  const n = axis.length;
  if (v <= axis[0]!) return [0, 0];
  if (v >= axis[n - 1]!) return [n - 2, 1];
  let i = 0;
  while (v > axis[i + 1]!) i++;
  return [i, (v - axis[i]!) / (axis[i + 1]! - axis[i]!)];
}
const cell = (a: number, f: number, g: number, p: number) => T.logRho[((a * NF + f) * NF81 + g) * NAP + p]! / 10000;

/** Orbit-mean NRLMSIS 2.1 total mass density (kg/m^3). Drivers outside the table range are clamped. */
export function msisDensity(altitudeKm: number, f107: number, f81: number, ap: number): number {
  const [ia, wa] = locate(T.alt, altitudeKm);
  const [jf, wf] = locate(T.f107, f107);
  const [jg, wg] = locate(T.f81, f81);
  const [jp, wp] = locate(T.ap, ap);
  let sum = 0;
  for (let da = 0; da < 2; da++) for (let df = 0; df < 2; df++) for (let dg = 0; dg < 2; dg++) for (let dp = 0; dp < 2; dp++) {
    const w = (da ? wa : 1 - wa) * (df ? wf : 1 - wf) * (dg ? wg : 1 - wg) * (dp ? wp : 1 - wp);
    if (w) sum += w * cell(ia + da, jf + df, jg + dg, jp + dp);
  }
  return 10 ** sum;
}

/** Kp equivalent for a 3-hour ap value (NOAA/GFZ conversion table). */
const AP_TABLE: [number, number][] = [
  [0, 0], [2, 0.33], [3, 0.67], [4, 1], [5, 1.33], [6, 1.67], [7, 2], [9, 2.33], [12, 2.67], [15, 3],
  [18, 3.33], [22, 3.67], [27, 4], [32, 4.33], [39, 4.67], [48, 5], [56, 5.33], [67, 5.67], [80, 6],
  [94, 6.33], [111, 6.67], [132, 7], [154, 7.33], [179, 7.67], [207, 8], [236, 8.33], [300, 8.67], [400, 9],
];
export function kpToAp(kp: number): number {
  for (let i = 1; i < AP_TABLE.length; i++) {
    const [ap1, kp1] = AP_TABLE[i]!;
    const [ap0, kp0] = AP_TABLE[i - 1]!;
    if (kp <= kp1) return ap0 + ((kp - kp0) / (kp1 - kp0 || 1)) * (ap1 - ap0);
  }
  return 400;
}
export function apToKp(ap: number): number {
  for (let i = 1; i < AP_TABLE.length; i++) {
    const [ap1, kp1] = AP_TABLE[i]!;
    const [ap0, kp0] = AP_TABLE[i - 1]!;
    if (ap <= ap1) return kp0 + ((ap - ap0) / (ap1 - ap0 || 1)) * (kp1 - kp0);
  }
  return 9;
}

export const QUIET_KP = 2; // reference 'quiet' conditions an orbit model would typically assume
export const QUIET_AP = 7; // ap equivalent of Kp 2
export const DEFAULT_BALLISTIC = 0.01; // Cd*A/m, m^2/kg (typical compact LEO satellite)
export const REENTRY_ALT_KM = 150;

export type ThermoInput = { f107: number; f81: number; kp: number };
export type ThermoApInput = { f107: number; f81: number; ap: number };

export type DragAssessment = {
  densityRatio: number; // storm density / quiet density at the same solar flux
  density: number; // kg/m^3
  densityQuiet: number; // kg/m^3 at quiet ap with the same solar flux
  decayKmPerDay: number; // circular-orbit altitude loss rate
  decayQuietKmPerDay: number;
  alongTrackKm24h: number; // along-track error after 24h if the extra drag is unmodeled
};

/** Circular-orbit altitude loss rate (km/day): da/dt = -rho * B * sqrt(mu * a). */
export function decayKmPerDay(altitudeKm: number, rho: number, ballistic: number): number {
  const aM = (R_EARTH + altitudeKm) * 1000;
  return (rho * ballistic * Math.sqrt(MU * 1e9 * aM) * 86400) / 1000;
}

/** Along-track error after `hours` from unmodeled extra decay: Δs = ¾ · n · ȧ · t². */
export function alongTrackKm(altitudeKm: number, extraDecayKmPerDay: number, hours: number): number {
  const aM = (R_EARTH + altitudeKm) * 1000;
  const n = Math.sqrt((MU * 1e9) / aM ** 3);
  const t = hours * 3600;
  return (0.75 * n * ((extraDecayKmPerDay * 1000) / 86400) * t * t) / 1000;
}

/** Drag at altitude under the given ap vs quiet geomagnetic conditions (ap 7, Kp 2) at the same solar flux. */
export function assessDragAp(altitudeKm: number, input: ThermoApInput, ballistic = DEFAULT_BALLISTIC): DragAssessment {
  const rho = msisDensity(altitudeKm, input.f107, input.f81, input.ap);
  const rhoQuiet = msisDensity(altitudeKm, input.f107, input.f81, Math.min(input.ap, QUIET_AP));
  const decay = decayKmPerDay(altitudeKm, rho, ballistic);
  const decayQuiet = decayKmPerDay(altitudeKm, rhoQuiet, ballistic);
  return {
    densityRatio: rho / rhoQuiet, density: rho, densityQuiet: rhoQuiet,
    decayKmPerDay: decay, decayQuietKmPerDay: decayQuiet,
    alongTrackKm24h: alongTrackKm(altitudeKm, decay - decayQuiet, 24),
  };
}

/** Same as assessDragAp with the 3-hour Kp converted to ap. */
export function assessDrag(altitudeKm: number, input: ThermoInput, ballistic = DEFAULT_BALLISTIC): DragAssessment {
  return assessDragAp(altitudeKm, { f107: input.f107, f81: input.f81, ap: kpToAp(input.kp) }, ballistic);
}

/** Days until a circular orbit decays to 150 km under constant conditions (capped). */
export function lifetimeDays(altitudeKm: number, input: ThermoApInput, ballistic: number, capDays = 3650): number {
  let days = 0;
  for (let h = altitudeKm; h > REENTRY_ALT_KM; h -= 2) {
    const rate = decayKmPerDay(h, msisDensity(h, input.f107, input.f81, input.ap), ballistic);
    days += Math.min(2, h - REENTRY_ALT_KM) / rate;
    if (days > capDays) return capDays;
  }
  return days;
}

/** Prototype drag severity for operator review (not validated operational criteria).
 * Scored on the along-track error after 24 h if the storm-time drag is not modeled (1 / 5 / 25 km for
 * WATCH / DEGRADED / SEVERE: beyond ~5 km, sensor cueing and conjunction screening degrade),
 * capped by the density increase over quiet (<5% nominal, <10% at most WATCH, <20% at most DEGRADED),
 * so a low orbit with large absolute drag is not flagged unless the storm actually changes it. */
export function dragLevel(d: DragAssessment): 0 | 1 | 2 | 3 {
  const e = d.alongTrackKm24h;
  const byError = e < 1 ? 0 : e < 5 ? 1 : e < 25 ? 2 : 3;
  const r = d.densityRatio;
  const cap = r < 1.05 ? 0 : r < 1.1 ? 1 : r < 1.2 ? 2 : 3;
  return Math.min(byError, cap) as 0 | 1 | 2 | 3;
}
