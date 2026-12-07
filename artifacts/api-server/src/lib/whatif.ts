import { gFromKp, missionImpacts, dragProfile } from "./mission-impacts";
import { getSatellites } from "./satellites";
import { fleetExposure } from "./exposure";
import { kpToAp } from "./thermosphere";

export type WhatIfInput = { kp: number; f107: number; r: number; s: number; electronFlux: number | null };

export async function buildWhatIf(input: WhatIfInput) {
  const now = new Date();
  const p = {
    time: now.toISOString(), endTime: new Date(now.getTime() + 3 * 3600000).toISOString(), day: 1, kind: "whatif" as const,
    confidence: "WHAT-IF · operator-entered conditions, not a forecast",
    kp: input.kp, g: gFromKp(input.kp), s: input.s, r: input.r, ap: Math.round(kpToAp(input.kp)),
    radioFlux: input.f107, f81: input.f107, electronFlux: input.electronFlux,
    radiationProbability: null, radioProbability: null,
  };
  const period = { ...p, drag: dragProfile(p.kp, p.radioFlux, p.f81), impacts: missionImpacts(p) };
  const fleet = await getSatellites();
  return { period, exposure: fleetExposure(fleet.satellites, [period]) };
}
