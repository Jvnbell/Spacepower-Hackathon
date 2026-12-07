// Transparent, global-mean thermosphere density model for drag screening.
//
// Exospheric temperature follows Jacchia (1970/71): a solar term driven by
// F10.7 and its 81-day mean, plus a geomagnetic heating term driven by Kp.
// Species densities use the closed-form Bates-Walker temperature profile with
// diffusive equilibrium above 120 km. Diurnal, seasonal and latitudinal terms
// are deliberately omitted: this is a relative (storm vs quiet) screening
// model, not NRLMSIS or a precision orbit-determination density.

const R_EARTH = 6371; // km
const MU = 398600.4418; // km^3/s^2
const K_B = 1.380649e-23;
const AMU = 1.66053907e-27;
const G0 = 9.80665;

// [mass amu, number density at 120 km (m^-3), thermal diffusion alpha]
const SPECIES: [number, number, number][] = [
  [28.0134, 3.0e17, 0], // N2
  [31.9988, 4.0e16, 0], // O2
  [15.9994, 7.6e16, 0], // O
  [4.0026, 3.4e13, -0.38], // He
];

export type ThermoInput = { f107: number; f81: number; kp: number };

export function exosphericTemperature({ f107, f81, kp }: ThermoInput): number {
  const solar = 379 + 3.24 * f81 + 1.3 * (f107 - f81);
  const geomagnetic = 28 * kp + 0.03 * Math.exp(kp);
  return solar + geomagnetic;
}

/** Total mass density (kg/m^3) at altitude km for an exospheric temperature. */
export function densityAt(altitudeKm: number, tInf: number): number {
  const z = Math.max(120, altitudeKm);
  // Jacchia (1971) lower-boundary temperature and gradient rise with Tinf,
  // which carries storm heating down to deployment altitudes (~200 km).
  const T120 = 371.67 + 0.0518806 * tInf - 294.3 * Math.exp(-0.00216222 * tInf);
  const grad120 = (1.9 * (T120 - 183)) / 35;
  const sigma = grad120 / Math.max(tInf - T120, 1);
  const xi = ((z - 120) * (R_EARTH + 120)) / (R_EARTH + z) * 1000; // m
  const sigmaM = sigma / 1000;
  const g120 = G0 * (R_EARTH / (R_EARTH + 120)) ** 2;
  const a = (tInf - T120) / tInf;
  let rho = 0;
  for (const [mass, n120, alpha] of SPECIES) {
    const m = mass * AMU;
    const gamma = (m * g120) / (sigmaM * K_B * tInf);
    const n = n120 * ((1 - a) / (1 - a * Math.exp(-sigmaM * xi))) ** (1 + alpha + gamma) * Math.exp(-sigmaM * gamma * xi);
    rho += n * m;
  }
  return rho;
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
export const DEFAULT_BALLISTIC = 0.01; // Cd*A/m, m^2/kg (typical compact LEO satellite)

export type DragAssessment = {
  densityRatio: number; // storm density / quiet density at the same solar flux
  density: number; // kg/m^3
  decayKmPerDay: number; // circular-orbit altitude loss rate
  alongTrackKm24h: number; // along-track error after 24h if the extra drag is unmodeled
  tInf: number;
};

/** Drag for a circular orbit at altitude km under the given conditions vs quiet geomagnetic conditions. */
export function assessDrag(altitudeKm: number, input: ThermoInput, ballistic = DEFAULT_BALLISTIC): DragAssessment {
  const tInf = exosphericTemperature(input);
  const tQuiet = exosphericTemperature({ ...input, kp: Math.min(input.kp, QUIET_KP) });
  const rho = densityAt(altitudeKm, tInf);
  const rhoQuiet = densityAt(altitudeKm, tQuiet);
  const aM = (R_EARTH + altitudeKm) * 1000;
  const muM = MU * 1e9;
  // da/dt = -rho * B * sqrt(mu * a)  (circular orbit)
  const decay = (r: number) => r * ballistic * Math.sqrt(muM * aM); // m/s
  const extra = decay(rho) - decay(rhoQuiet);
  const n = Math.sqrt(muM / aM ** 3);
  const t = 86400;
  return {
    densityRatio: rho / rhoQuiet,
    density: rho,
    decayKmPerDay: (decay(rho) * 86400) / 1000,
    alongTrackKm24h: (0.75 * n * extra * t * t) / 1000,
    tInf,
  };
}

/** Prototype drag severity thresholds for operator review (not validated operational criteria).
 * Based on the storm-time density increase over quiet conditions; deployment and very low orbits
 * have less margin, so they escalate at smaller increases. */
export function dragLevel(d: DragAssessment, altitudeKm: number): 0 | 1 | 2 | 3 {
  const r = d.densityRatio;
  if (altitudeKm < 300) return r >= 1.35 ? 3 : r >= 1.2 ? 2 : r >= 1.1 ? 1 : 0;
  if (altitudeKm < 1000) return r >= 2.5 ? 3 : r >= 1.6 ? 2 : r >= 1.25 ? 1 : 0;
  return 0; // drag is negligible above ~1000 km
}
