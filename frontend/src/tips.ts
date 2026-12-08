import type { GoCall } from './api'

export const TIP = {
  G: 'NOAA G-scale (geomagnetic storms, G1–G5), set by Kp. Drives atmospheric drag, GNSS errors, high-latitude HF absorption and surface charging.',
  R: 'NOAA R-scale (radio blackouts, R1–R5), set by GOES X-ray flux. Sunlit-side HF and GNSS degradation for minutes to hours.',
  S: 'NOAA S-scale (solar radiation storms, S1–S5), set by ≥10 MeV protons. Single-event upsets in avionics, star-tracker noise, polar HF blackout.',
  kp: 'Planetary K index (0–9): global geomagnetic activity over 3 hours. Kp 5 = G1 storm. Main driver of upper-atmosphere heating and drag.',
  ap: 'ap index: the linear form of Kp averaged over 9 hours. Input to the NRLMSIS 2.1 density model.',
  f107: '10.7 cm solar radio flux (sfu): proxy for solar EUV, which sets baseline upper-atmosphere density. Higher means more drag.',
  xray: 'GOES X-ray flux shown as flare class (A/B/C/M/X). M1 or above = R1 radio blackout on the sunlit side.',
  proton: 'GOES ≥10 MeV proton flux. 10 pfu = S1 radiation storm: electronics upsets and sensor noise.',
  electron: 'GOES ≥2 MeV electron flux. Above 1,000 pfu raises internal charging risk for GEO and MEO spacecraft.',
  sw: 'Solar wind speed at L1, about 1 hour upstream. Fast streams (>500 km/s) with southward Bz drive storms.',
  bz: 'North-south interplanetary magnetic field at L1. Sustained negative (southward) Bz feeds energy into the magnetosphere.',
  dst: 'Kyoto Dst (nT): ring-current storm strength. Below −50 nT is a moderate storm. Context only; does not change ratings.',
  tec: 'Peak total electron content (NOAA GloTEC). Higher TEC means larger single-frequency GNSS range errors. Context only.',
}

const LEVEL_TIP: Record<string, string> = {
  NOMINAL: 'no expected mission impact.',
  WATCH: 'minor impact possible; keep monitoring.',
  ELEVATED: 'impact likely; prepare mitigations.',
  HIGH: 'significant impact expected; act now.',
  SEVERE: 'major impact; protect assets and change operations.',
  'NOT ASSESSED': 'required data is missing, so this was not rated. Never treated as nominal.',
  'N/A': 'not applicable or not assessed for this item.',
  NONE: 'no concern found by this check.',
  LOW: 'minor concern; monitor.',
  MEDIUM: 'real concern; prepare a response.',
  REPLAY: 'historical Starlink Group 4-7 replay (Feb 2022), rated HIGH drag in hindsight.',
}
export const levelTip = (l: string) => `${l === 'NONE' ? 'NONE / NEGLIGIBLE' : l}: ${LEVEL_TIP[l] ?? ''}`

const CALL_TIP: Record<string, string> = {
  GO: 'GO: every hazard is at WATCH or below. Space weather does not constrain this.',
  CAUTION: 'CAUTION: a hazard is ELEVATED. Proceed with mitigations, extra monitoring or a hold-point review.',
  'NO-GO': 'NO-GO: a hazard is HIGH or worse. Hold, slip or change the plan.',
}
export const callTip = (c: GoCall | undefined, driver?: string | null) =>
  (c ? CALL_TIP[c] : 'Not assessed: data is missing or the launch is beyond the forecast.') + (driver ? `\nDriver: ${driver}` : '') + '\nThresholds are planning defaults.'

export const MODE_TIP: Record<string, string> = {
  risk: 'Combined risk for each tracked satellite and upcoming launch: collision risk from other objects plus space weather.',
  coa: 'Launch Go/No-Go, mission phases and ranked courses of action (proceed, slip, raise, mitigate).',
  live: 'Current NOAA SWPC conditions translated into impacts on each mission line, with the 3-day forecast.',
  replay: 'Step through a past storm to see when the tool would have flagged risk.',
  whatif: 'Set Kp, flare, protons and electrons by hand to see how impacts change.',
}

export const KPI_TIP: Record<string, string> = {
  'Planned drag risk': 'Drag rating for the planned insertion orbit across the exposure window, from forecast Kp and NRLMSIS 2.1.',
  'Density vs quiet': 'How much denser the air is at this altitude than on a geomagnetically quiet day (NRLMSIS 2.1).',
  'Altitude lost before raising': 'Altitude the spacecraft loses to drag before it can raise its orbit.',
  'Unmodeled track error': 'Position error after this time if the catalog element set does not account for storm drag.',
  'Altitude loss': 'Current decay rate at the deployment altitude, compared with a quiet day.',
  'Drag risk': 'Drag rating for the deployment orbit at this replay step.',
  'Forecast peak Kp': 'Highest Kp in the NOAA 3-day forecast.',
  'Lead time': 'Hours from now until the forecast peak.',
  'Risk at forecast peak': 'Overall mission risk using the forecast-peak conditions with the same rules.',
  'Flare / proton odds (today)': 'NOAA probability of an R1–R2 flare and an S1+ proton event today.',
}
