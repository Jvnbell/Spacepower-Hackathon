import { assessDrag, dragLevel, type DragAssessment } from "./thermosphere";

export type Severity = "green" | "yellow" | "orange" | "red" | "unknown";
export const REFERENCE_ALTITUDES = [250, 400, 550] as const;
export type DragRef = { altitudeKm: number; densityRatio: number; alongTrackKm24h: number; decayKmPerDay: number; level: number };
export function dragProfile(kp: number | null, f107: number | null, f81: number | null): DragRef[] {
  if (kp === null || f107 === null) return [];
  return REFERENCE_ALTITUDES.map(h => {
    const d: DragAssessment = assessDrag(h, { kp, f107, f81: f81 ?? f107 });
    return {
      altitudeKm: h, densityRatio: +d.densityRatio.toFixed(3), alongTrackKm24h: +d.alongTrackKm24h.toFixed(2),
      decayKmPerDay: +d.decayKmPerDay.toFixed(3), level: dragLevel(d),
    };
  });
}
/**
 * NOAA G scale from Kp in thirds. Each whole Kp value covers its minus, neutral and plus thirds,
 * so 5- (4.67) is G1, 6- (5.67) is G2 and so on; NOAA assigns 9- (8.67) to G4 and only 9o to G5.
 * Half-third margins absorb rounding of 4.67/4.66 style values.
 */
export function gFromKp(kp: number | null): number | null {
  if (kp === null) return null;
  return kp < 4.5 ? 0 : kp < 5.5 ? 1 : kp < 6.5 ? 2 : kp < 7.5 ? 3 : kp < 8.84 ? 4 : 5;
}
export const severity = (n: number | null): Severity => n === null ? "unknown" : n === 0 ? "green" : n === 1 ? "yellow" : n === 2 ? "orange" : "red";
export function missionImpacts(p: {
  kp:number|null; g:number|null; s:number|null; r:number|null;
  kind:string; radiationProbability:number|null; radioProbability:number|null;
  radioFlux?:number|null; f81?:number|null; electronFlux?:number|null;
}) {
  const drag = dragProfile(p.kp, p.radioFlux ?? null, p.f81 ?? null);
  const ref400 = drag.find(d => d.altitudeKm === 400);
  const dragText = drag.length
    ? `NRLMSIS 2.1 thermosphere (orbit-mean density, F10.7=${p.radioFlux}, 81-day mean=${p.f81 ?? p.radioFlux}): density vs quiet (Kp 2) ` +
      drag.map(d => `${d.altitudeKm} km ×${d.densityRatio.toFixed(2)} (≈${d.alongTrackKm24h.toFixed(1)} km along-track error after 24 h if unmodeled)`).join("; ") +
      ". Orbit-averaged NRLMSIS 2.1 density (local time, ±60° latitude, season) with a 0.01 m²/kg ballistic coefficient; a screening estimate, not a precision orbit-determination density. "
    : "Solar flux unavailable, so no density estimate was computed; screening uses the NOAA G scale only. ";
  const electronAlert = p.electronFlux !== null && p.electronFlux !== undefined && p.electronFlux >= 1000;
  const kindText = p.kind === "outlook" ? "Lower-confidence daily outlook; Kp is the daily maximum, not a 3-hour value."
    : p.kind === "replay" ? "Historical replay of archived observations (CelesTrak SW-All: GFZ Kp/ap, F10.7); the archive has no S/R levels."
    : p.kind === "whatif" ? "What-if scenario with operator-entered conditions; not a forecast."
    : "Three-hour Kp forecast; G inferred from NOAA thresholds.";
  const context = `${kindText} Kp=${p.kp ?? "unavailable"}, G=${p.g ?? "unavailable"}, S=${p.s ?? "not forecast as a level"}, R=${p.r ?? "not forecast as a level"}. `;
  const geomag = "NOAA G scale: Kp 5 (5− to 5+)→G1, 6→G2, 7→G3, 8 (8− to 8+ and 9−)→G4, 9→G5. ";
  const sRisk = p.s !== null ? p.s : null;
  const make = (id:string,name:string,level:number|null,summary:string,action:string,why:string) => ({
    id,name,severity:severity(level),
    summary: level === null ? "Insufficient forecast data to determine this risk." : level === 0 ? "No elevated risk indicated by the available scale." : summary,
    action:level === null ? "Review current NOAA alerts and mission telemetry; do not assume nominal conditions." : level === 0 ? "Continue routine monitoring and established mission procedures." : action,
    why: context + why + " Qualitative screening only: not a mission-specific performance prediction. Operator verification required.",
  });
  const g = p.g;
  return [
    make("pnt","GPS / PNT accuracy",g === null ? null : g < 2 ? 0 : g === 2 ? 1 : g === 3 ? 2 : 3,
      "Ionospheric disturbances may degrade satellite navigation accuracy, especially at high latitudes.",
      "Cross-check PNT against independent navigation sources; monitor integrity and defer precision-critical activity if degraded.",
      geomag + "NOAA G2 notes high-latitude propagation effects; G3 intermittent satellite-navigation problems; G4 degradation for hours; G5 for days. Geographic markers are schematic, not a measured error map."),
    make("hf","HF communications", p.r === null && g === null && sRisk === null ? null : Math.max(p.r ?? 0, g !== null && g >= 3 ? g - 1 : 0, sRisk !== null && sRisk >= 2 ? sRisk : 0) || (p.r === null ? null : 0),
      "HF propagation can weaken or black out on the sunlit side; radiation storms can disrupt polar paths.",
      "Check link quality, prepare alternate frequencies and non-HF paths; avoid relying on a single polar HF circuit.",
      "NOAA R1 begins at M1 X-ray flux (10⁻⁵ W/m²), R2 M5, R3 X1, R4 X10, R5 X20. R1 weak daytime HF; R3 wide-area blackout; R5 complete sunlit-side blackout. S2+ can degrade polar HF; G3+ can disrupt HF. " + (p.radioProbability !== null ? `NOAA R1–R2 probability ${p.radioProbability}%; a probability is not an R level. ` : "No flare occurrence is inferred from Kp. ")),
    make("satcom","SATCOM / UHF scintillation",g === null ? null : g < 3 ? 0 : g === 3 ? 1 : g === 4 ? 2 : 3,
      "Disturbed ionospheric propagation may cause intermittent UHF satellite link fading.",
      "Monitor link margin and error rates; prepare alternate paths and schedule critical transfers with redundancy.",
      geomag + "NOAA G3+ describes intermittent satellite-navigation and radio propagation effects. UHF scintillation is an operator screening inference, NOT a NOAA UHF threshold or a local scintillation forecast."),
    make("drag","LEO drag / tracking custody",g === null ? null : Math.max(g === 0 ? 0 : g <= 2 ? 1 : g === 3 ? 2 : 3, ref400?.level ?? 0),
      "Atmospheric heating may increase LEO drag and reduce orbit prediction accuracy, complicating custody.",
      "Refresh orbit solutions from tracking observations, increase custody checks, and review maneuver timing.",
      geomag + "NOAA G1: minor satellite operational effects; G2: possible drag and orbit-prediction changes; G3: increased low-orbit drag; G4/G5: tracking and orientation problems. G1 custody caution is a conservative screening inference. " + dragText + "Severity is the higher of the G-scale screen and the modeled 400 km drag (24 h unmodeled along-track error, capped by the density increase)."),
    make("charging","Spacecraft charging / single-event upsets",g === null && sRisk === null && !electronAlert ? null : Math.max(g !== null && g >= 2 ? g - 1 : 0,sRisk ?? 0,electronAlert ? 1 : 0) || (sRisk === null ? null : 0),
      "Charging or energetic particles may increase spacecraft anomalies, memory errors and component risk.",
      "Review anomaly telemetry, radiation procedures and fault protection; defer nonessential sensitive operations when warranted.",
      geomag + "NOAA G2/G3: charging and orientation issues. S1 begins at ≥10 pfu (>10 MeV protons); S2 ≥100; S3 ≥1,000; S4 ≥10,000; S5 ≥100,000. S2 rare single-event upsets; S3 memory effects; S4/S5 component damage possible. " + (p.radiationProbability !== null ? `NOAA S1+ probability ${p.radiationProbability}%; no S level inferred. ` : "Radiation risk is unknown without S data. ") + (p.electronFlux !== null && p.electronFlux !== undefined ? `GOES ≥2 MeV electron flux ${Math.round(p.electronFlux)} pfu (NOAA alert threshold 1,000 pfu for internal/deep-dielectric charging${electronAlert ? ": EXCEEDED" : ""}). ` : "")),
    make("radar","Radar / space domain awareness",g === null ? null : g < 3 ? 0 : g === 3 ? 1 : g === 4 ? 2 : 3,
      "Disturbed ionospheric paths may affect radar propagation and bias space-domain measurements.",
      "Check sensor residuals and calibration; corroborate detections with independent sensors before updating custody.",
      geomag + "This radar/SDA screening rule is an inference from NOAA G3+ ionospheric and propagation effects, not a NOAA radar-specific performance threshold."),
  ];
}
