import { assessDragAp, alongTrackKm, decayKmPerDay, kpToAp, lifetimeDays, msisDensity, QUIET_AP, dragLevel } from "./thermosphere";
import { gFromKp, severity, type Severity } from "./mission-impacts";
import type { Launch, RecentGroup } from "./launches";

// Launch / early-orbit courses of action under forecast space weather. Every COA is
// scored with the same NRLMSIS 2.1 drag model as the rest of the app, over the time a
// newly deployed spacecraft spends at its insertion altitude before orbit raising.

export const DEFAULT_EXPOSURE_H = 72;
const LOW_DRAG_FACTOR = 0.5; // minimum cross-section attitude halves Cd·A/m (planning assumption)
const MAX_SLIP_H = 7 * 24;
const STEP_H = 3;
const TARGET = 1; // WATCH
const LEVEL = ["NOMINAL", "WATCH", "DEGRADED", "SEVERE"] as const;

/** One forecast or archive step. `ap` is the 3-hour ap (or daily Ap for outlook days). */
export type SeriesRow = {
  time: string; endTime: string; kind: string; confidence: string;
  kp: number | null; ap: number | null; f107: number | null; f81: number | null;
  radiationProbability?: number | null; radioProbability?: number | null;
};

export type CoaEval = {
  altKm: number; ballistic: number; exposureH: number;
  kpMax: number; kpMaxTime: string; g: number | null; apEff: number; f107: number; f81: number;
  confidence: string; severity: Severity; level: string;
  densityRatio: number; decayKmPerDay: number; decayQuietKmPerDay: number; alongTrackKm24h: number;
  altitudeLossKm: number; lifetimeDays: number | null; lifetimeQuietDays: number | null;
};
export type Coa = {
  id: string; kind: "proceed" | "slip" | "raise" | "mitigate"; title: string; summary: string;
  actions: string[]; tradeoffs: string[]; feasible: boolean; delayH: number; altDeltaKm: number;
  severity: Severity; level: string; costRank: number; recommended: boolean; eval: CoaEval | null;
};
export type CoaResult = {
  name: string; start: string; altKm: number; ballistic: number; exposureH: number;
  status: "assessed" | "beyond_horizon" | "insufficient_data" | "not_applicable";
  message: string | null; forecastStart: string | null; forecastEnd: string | null;
  plan: CoaEval | null; coas: Coa[]; recommendedId: string | null;
  assumptions: string[]; launchFactors: string[];
};

const ms = (t: string) => Date.parse(t);
const fmt = (t: number) => new Date(t).toISOString().slice(5, 16).replace("T", " ") + "Z";

type Window = { kpMax: number; kpMaxTime: string; apEff: number; f107: number; f81: number; confidence: string } | "missing" | null;

/** Worst conditions in [start, start+hours): null past the series, "missing" if any step lacks Kp or F10.7. */
export function forecastWindow(series: SeriesRow[], start: number, hours: number): Window {
  const end = start + hours * 3600_000;
  if (!series.length || start < ms(series[0]!.time) || end > ms(series.at(-1)!.endTime)) return null;
  const rows = series.filter(r => ms(r.endTime) > start && ms(r.time) < end);
  if (!rows.length) return null;
  if (rows.some(r => r.kp === null) || !rows.some(r => r.f107 !== null)) return "missing";
  const ap = rows.map(r => r.ap ?? kpToAp(r.kp!));
  const threeHour = rows.map(r => ms(r.endTime) - ms(r.time) <= 3 * 3600_000);
  // Thermosphere responds over several hours: score the worst 9-hour mean of 3-hour ap (daily Ap as-is).
  const apEff = Math.max(...ap.map((v, i) => {
    if (!threeHour[i]) return v;
    const span = ap.slice(Math.max(0, i - 2), i + 1).filter((_, k) => threeHour[Math.max(0, i - 2) + k]);
    return span.reduce((a, b) => a + b, 0) / span.length;
  }));
  const peak = rows.reduce((a, b) => (b.kp! > a.kp! ? b : a));
  const kinds = new Set(rows.map(r => r.kind));
  const confidence = kinds.has("outlook") ? "Lower confidence: includes NOAA 27-day outlook days (daily max Kp / daily Ap)"
    : kinds.has("replay") ? "Hindsight: archived observed Kp/ap, not the forecast available at the time"
    : "NOAA SWPC 3-day forecast (3-hourly Kp)";
  const solar = rows.find(r => r.f107 !== null)!;
  return { kpMax: peak.kp!, kpMaxTime: peak.time, apEff: +apEff.toFixed(1), f107: solar.f107!, f81: solar.f81 ?? solar.f107!, confidence };
}

export function evaluate(altKm: number, ballistic: number, start: number, exposureH: number, series: SeriesRow[]): CoaEval | "missing" | null {
  const w = forecastWindow(series, start, exposureH);
  if (w === null || w === "missing") return w;
  const env = { f107: w.f107, f81: w.f81, ap: w.apEff };
  const d = assessDragAp(altKm, env, ballistic);
  const lvl = dragLevel(d);
  return {
    altKm, ballistic, exposureH, kpMax: w.kpMax, kpMaxTime: w.kpMaxTime, g: gFromKp(w.kpMax), apEff: w.apEff,
    f107: w.f107, f81: w.f81, confidence: w.confidence, severity: severity(lvl), level: LEVEL[lvl],
    densityRatio: +d.densityRatio.toFixed(3), decayKmPerDay: +d.decayKmPerDay.toFixed(2), decayQuietKmPerDay: +d.decayQuietKmPerDay.toFixed(2),
    alongTrackKm24h: +d.alongTrackKm24h.toFixed(1), altitudeLossKm: +(d.decayKmPerDay * exposureH / 24).toFixed(1),
    lifetimeDays: altKm < 400 ? +lifetimeDays(altKm, env, ballistic).toFixed(1) : null,
    lifetimeQuietDays: altKm < 400 ? +lifetimeDays(altKm, { ...env, ap: Math.min(env.ap, QUIET_AP) }, ballistic).toFixed(1) : null,
  };
}

const RANK: Record<Severity, number> = { unknown: 9, green: 0, yellow: 1, orange: 2, red: 3 };
const rank = (e: CoaEval) => RANK[e.severity];
// Unknown sorts above nominal: unknown is never treated as green.
const SORT: Record<Severity, number> = { red: 5, orange: 4, yellow: 3, unknown: 2, green: 1 };

function coa(id: string, kind: Coa["kind"], title: string, ev: CoaEval | null, summary: string, actions: string[], tradeoffs: string[],
  opts: { feasible?: boolean; delayH?: number; altDeltaKm?: number; costRank: number }): Coa {
  return {
    id, kind, title, summary, actions, tradeoffs, feasible: (opts.feasible ?? true) && ev !== null,
    delayH: opts.delayH ?? 0, altDeltaKm: opts.altDeltaKm ?? 0, costRank: opts.costRank,
    severity: ev?.severity ?? "unknown", level: ev?.level ?? "NOT ASSESSED", recommended: false, eval: ev,
  };
}

/** Shorten the exposure window to the forecast end when the launch is inside coverage but the full window is not (min 24 h). */
export function fitExposure(series: SeriesRow[], start: number, exposureH: number): { exposureH: number; truncated: boolean } {
  const end = series.length ? ms(series.at(-1)!.endTime) : 0;
  const left = Math.floor((end - start) / (3 * 3600_000)) * 3;
  if (start + exposureH * 3600_000 <= end || left < 24) return { exposureH, truncated: false };
  return { exposureH: left, truncated: true };
}

export function buildCoas(input: {
  name: string; start: string; altKm: number; ballistic: number; exposureH: number; series: SeriesRow[]; extraAssumptions?: string[];
}): CoaResult {
  const { name, altKm, ballistic, series } = input;
  const start = ms(input.start);
  const fit = fitExposure(series, start, input.exposureH);
  const exposureH = fit.exposureH;
  const base: CoaResult = {
    name, start: new Date(start).toISOString(), altKm, ballistic, exposureH, status: "assessed", message: null,
    forecastStart: series[0]?.time ?? null, forecastEnd: series.at(-1)?.endTime ?? null,
    plan: null, coas: [], recommendedId: null, launchFactors: launchFactors(series, start),
    assumptions: [
      ...(input.extraAssumptions ?? []),
      ...(fit.truncated ? [`Exposure shortened from ${input.exposureH} h to ${exposureH} h: the forecast ends ${fmt(ms(series.at(-1)!.endTime))}. Drag after that is not assessed.`] : []),
      `Spacecraft stays ${exposureH} h at ${altKm} km before orbit raising; ballistic coefficient Cd·A/m = ${ballistic} m²/kg.`,
      `Drag from orbit-averaged NRLMSIS 2.1 density at the window's worst 9-hour mean ap vs quiet ap ${QUIET_AP} (Kp 2), same solar flux.`,
      "Severity: 24 h unmodeled along-track error 1 / 5 / 25 km → WATCH / DEGRADED / SEVERE, capped by the density increase. Prototype thresholds.",
      `Target for slip and raise COAs: drag risk at or below WATCH. Low-drag attitude assumed to halve Cd·A/m.`,
    ],
  };
  const plan = evaluate(altKm, ballistic, start, exposureH, series);
  if (plan === null) {
    return { ...base, status: "beyond_horizon",
      message: `The ${exposureH} h exposure window (${fmt(start)} onward) is outside the forecast coverage (${base.forecastStart ? fmt(ms(base.forecastStart)) : "n/a"} to ${base.forecastEnd ? fmt(ms(base.forecastEnd)) : "n/a"}). Re-assess when it enters the 10-day outlook; 3-hourly fidelity begins 3 days out.` };
  }
  if (plan === "missing") {
    return { ...base, status: "insufficient_data", message: "Kp or F10.7 is unavailable for part of the exposure window, so drag cannot be assessed. Unknown is not nominal: check the source health panel." };
  }
  const coas: Coa[] = [coa("COA-1", "proceed", "Proceed as planned", plan,
    `Launch ${fmt(start)}; deploy at ${altKm} km. Peak Kp ${plan.kpMax.toFixed(1)} (G${plan.g}) in the exposure window; density ×${plan.densityRatio.toFixed(2)} vs quiet, ~${plan.alongTrackKm24h} km unmodeled along-track error after 24 h, ~${plan.altitudeLossKm} km altitude loss over ${exposureH} h.`,
    ["Standard launch-day space-weather check-in with the 557th Weather Wing / NOAA SWPC."],
    rank(plan) <= TARGET ? ["No schedule or performance cost."] : ["Accepts elevated drag loss and degraded early-orbit custody during the storm."],
    { costRank: 0 })];

  // Earliest slip (3-hour steps, up to 7 days or the end of the forecast) that brings risk to WATCH.
  if (rank(plan) <= TARGET) {
    coas.push(coa("COA-2", "slip", "Slip launch", null, "Not required: the planned window is already at or below WATCH.", [], [], { feasible: false, costRank: 2 }));
  } else {
    let found: { h: number; ev: CoaEval } | null = null;
    for (let h = STEP_H; h <= MAX_SLIP_H; h += STEP_H) {
      const ev = evaluate(altKm, ballistic, start + h * 3600_000, exposureH, series);
      if (ev === null) break;
      if (ev !== "missing" && rank(ev) <= TARGET) { found = { h, ev }; break; }
    }
    coas.push(found
      ? coa("COA-2", "slip", `Slip launch ${found.h} h`, found.ev,
        `Earliest window where drag risk falls to ${found.ev.level}: ${fmt(start + found.h * 3600_000)}. Peak Kp ${found.ev.kpMax.toFixed(1)}, density ×${found.ev.densityRatio.toFixed(2)} vs quiet.`,
        ["Coordinate a new range slot with the launch provider and range.", "Re-run this assessment at each NOAA forecast issue until launch."],
        [`${found.h} h schedule slip; range, recovery-asset and team rescheduling.`, "Forecast skill beyond 24–48 h is limited; the clear window may move."],
        { delayH: found.h, costRank: found.h <= 24 ? 2 : 4 })
      : coa("COA-2", "slip", "Slip launch", null, `No start within ${MAX_SLIP_H / 24} days that the forecast covers brings drag risk to WATCH.`, [], [], { feasible: false, costRank: 4 }));
  }

  // Lowest raised insertion (+10 km steps, up to +250 km) that brings risk to WATCH.
  if (rank(plan) <= TARGET) {
    coas.push(coa("COA-3", "raise", "Raise insertion altitude", null, "Not required: the planned insertion is already at or below WATCH.", [], [], { feasible: false, costRank: 3 }));
  } else {
    let raised: CoaEval | null = null;
    for (let alt = altKm + 10; alt <= altKm + 250; alt += 10) {
      const ev = evaluate(alt, ballistic, start, exposureH, series);
      if (ev && ev !== "missing" && rank(ev) <= TARGET) { raised = ev; break; }
    }
    coas.push(raised
      ? coa("COA-3", "raise", `Raise insertion to ${raised.altKm} km`, raised,
        `Keep the window; insert ${raised.altKm - altKm} km higher. Density ×${raised.densityRatio.toFixed(2)} vs quiet, ~${raised.alongTrackKm24h} km along-track error after 24 h.`,
        ["Request a revised insertion target from the launch provider.", "Update conjunction screening for the new insertion orbit."],
        ["Uses vehicle performance margin: fewer payloads or reduced recovery margin.", "A failed satellite takes longer to passively deorbit from a higher insertion."],
        { altDeltaKm: raised.altKm - altKm, costRank: 3 })
      : coa("COA-3", "raise", "Raise insertion altitude", null, "No insertion within +250 km brings drag risk to WATCH.", [], [], { feasible: false, costRank: 3 }));
  }

  // Launch on time, fly low-drag attitude and start orbit raising within 24 h.
  const mitH = Math.min(24, exposureH);
  const mit = evaluate(altKm, +(ballistic * LOW_DRAG_FACTOR).toFixed(4), start, mitH, series);
  const mitEval = mit && mit !== "missing" ? mit : null;
  coas.push(coa("COA-4", "mitigate", "Proceed with drag mitigations", mitEval,
    `Launch on time; fly minimum cross-section attitude after separation and begin orbit raising within ${mitH} h.` +
      (mitEval ? ` ~${mitEval.altitudeLossKm} km altitude loss before raising; ~${mitEval.alongTrackKm24h} km along-track error after 24 h.` : ""),
    ["Command low-drag attitude at separation.", "Expedite checkout so propulsion is available within 24 h.", "Request priority tracking and element-set refresh every 6–8 h during the storm."],
    ["Relies on early-orbit checkout succeeding; a spacecraft in safe mode cannot raise its orbit.", "Halved cross-section is a planning estimate, not a vehicle-specific value."],
    { costRank: 1 }));

  const feasible = coas.filter(c => c.feasible && c.eval);
  const best = feasible.sort((a, b) => RANK[a.severity] - RANK[b.severity] || a.costRank - b.costRank)[0] ?? null;
  for (const c of coas) c.recommended = c.id === best?.id;
  return { ...base, plan, coas, recommendedId: best?.id ?? null };
}

/** NOAA probabilities on the launch day that matter beyond drag. Probabilities stay probabilities. */
function launchFactors(series: SeriesRow[], start: number): string[] {
  const row = series.find(r => ms(r.time) <= start && start < ms(r.endTime));
  if (!row) return [];
  const out: string[] = [];
  if (row.radiationProbability != null) out.push(`NOAA S1+ radiation storm probability ${row.radiationProbability}% on launch day (avionics single-event upsets).`);
  if (row.radioProbability != null) out.push(`NOAA R1–R2 radio blackout probability ${row.radioProbability}% on launch day (HF range and telemetry links on the sunlit side).`);
  if (row.kp !== null && (gFromKp(row.kp) ?? 0) >= 1) out.push(`Kp ${row.kp.toFixed(1)} (G${gFromKp(row.kp)}) at launch time: expect GNSS and HF degradation at high latitudes.`);
  return out;
}

export type LaunchRow = Launch & {
  assessment: "assessed" | "beyond_horizon" | "insufficient_data" | "not_applicable";
  severity: Severity; level: string; kpMax: number | null; confidence: string | null;
};

export function launchBoard(launches: Launch[], series: SeriesRow[]): LaunchRow[] {
  return launches.map(l => {
    const start = ms(l.windowStart ?? l.net);
    const row = { ...l, severity: "unknown" as Severity, kpMax: null as number | null, confidence: null as string | null };
    if (!l.dragRelevant || l.insertionAltKm === null) return { ...row, assessment: "not_applicable" as const, level: "NOT APPLICABLE" };
    const ev = evaluate(l.insertionAltKm, l.ballistic, start, fitExposure(series, start, DEFAULT_EXPOSURE_H).exposureH, series);
    if (ev === null) return { ...row, assessment: "beyond_horizon" as const, level: "BEYOND HORIZON" };
    if (ev === "missing") return { ...row, assessment: "insufficient_data" as const, level: "UNKNOWN" };
    return { ...row, assessment: "assessed" as const, severity: ev.severity, level: ev.level, kpMax: ev.kpMax, confidence: ev.confidence };
  });
}

export function coaForLaunch(l: Launch, series: SeriesRow[], o: { altKm?: number; ballistic?: number; exposureH?: number }): CoaResult {
  const altKm = o.altKm ?? l.insertionAltKm;
  const ballistic = o.ballistic ?? l.ballistic;
  const exposureH = o.exposureH ?? DEFAULT_EXPOSURE_H;
  const assumptions = [
    o.altKm !== undefined ? `Insertion altitude ${o.altKm} km entered by the operator.` : l.insertionNote,
    ...(l.dateFirm ? [] : [`Launch date precision is "${l.netPrecision}": the NET date is a placeholder.`]),
  ];
  if (altKm === null || (!l.dragRelevant && o.altKm === undefined)) {
    return {
      name: l.name, start: l.windowStart ?? l.net, altKm: 0, ballistic, exposureH, status: "not_applicable",
      message: `${l.orbit} mission: no extended low-altitude exposure, so drag COAs do not apply. Radiation, charging and HF effects still apply in the Live view.`,
      forecastStart: series[0]?.time ?? null, forecastEnd: series.at(-1)?.endTime ?? null,
      plan: null, coas: [], recommendedId: null, assumptions, launchFactors: launchFactors(series, ms(l.windowStart ?? l.net)),
    };
  }
  return buildCoas({ name: l.name, start: l.windowStart ?? l.net, altKm, ballistic, exposureH, series, extraAssumptions: assumptions });
}

export type RecentRisk = {
  designator: string; launchName: string; launchNet: string | null; provider: string | null; orbit: string | null;
  objects: number; leoObjects: number;
  lowest: { name: string; noradId: string; perigeeKm: number; apogeeKm: number; inclination: number; observedDecayKmDay: number | null; epoch: string };
  severity: Severity; level: string; action: string; reentering: boolean;
  forecast: { kpMax: number; apEff: number; densityChange: number; predictedDecayKmDay: number; alongTrackKm24h: number; method: string; confidence: string } | null;
};

/** Recently launched objects screened against the next 72 h: how much will the forecast change their drag vs today? */
export function recentObjectRisks(groups: RecentGroup[], series: SeriesRow[], now: number, apNow: number | null): RecentRisk[] {
  const w = forecastWindow(series, Math.max(now, ms(series[0]?.time ?? new Date(now).toISOString())), DEFAULT_EXPOSURE_H);
  return groups.map((g): RecentRisk => {
    const leo = g.objects.filter(o => o.perigeeKm < 1000);
    const o = leo[0] ?? g.objects[0]!;
    const row: RecentRisk = {
      designator: g.designator, launchName: g.launch?.name ?? `Launch ${g.designator}`, launchNet: g.launch?.net ?? null,
      provider: g.launch?.provider ?? null, orbit: g.launch?.orbit ?? null, objects: g.objects.length, leoObjects: leo.length,
      lowest: { name: o.name, noradId: o.noradId, perigeeKm: o.perigeeKm, apogeeKm: o.apogeeKm, inclination: o.inclination, observedDecayKmDay: o.observedDecayKmDay, epoch: o.epoch },
      severity: "green", level: "NOMINAL", action: "No low-orbit objects: drag is not a factor. Routine custody.", reentering: false, forecast: null,
    };
    if (!leo.length) return row;
    if (w === null || w === "missing") return { ...row, severity: "unknown", level: "UNKNOWN", action: "Forecast for the next 72 h unavailable: drag risk cannot be assessed." };
    const alt = Math.max(o.perigeeKm, 150);
    const ref = apNow ?? QUIET_AP;
    const ratio = msisDensity(alt, w.f107, w.f81, w.apEff) / msisDensity(alt, w.f107, w.f81, ref);
    // Scale the object's own observed decay (encodes its real ballistic coefficient) when the elements give one;
    // otherwise model it with a typical 0.01 m²/kg.
    const observed = o.observedDecayKmDay;
    const modeled = decayKmPerDay(alt, msisDensity(alt, w.f107, w.f81, ref), 0.01);
    const baseDecay = observed !== null && observed > 0.001 ? observed : modeled;
    const predicted = baseDecay * ratio;
    const err = alongTrackKm(alt, Math.abs(predicted - baseDecay), 24);
    let lvl = err < 1 ? 0 : err < 5 ? 1 : err < 25 ? 2 : 3;
    const reentering = o.perigeeKm < 200 && (observed ?? 0) > 3;
    let action = lvl >= 2 ? "Refresh element sets every 6–8 h; owner should expedite orbit raising or fly low-drag attitude."
      : lvl === 1 ? "Monitor; refresh element sets daily." : "Routine custody.";
    if (reentering) { lvl = Math.max(lvl, 3); action = "Decaying fast: re-entry within days regardless of COA. Issue a re-entry assessment and track at high cadence."; }
    return {
      ...row, severity: severity(lvl), level: LEVEL[lvl]!, action, reentering,
      forecast: {
        kpMax: w.kpMax, apEff: w.apEff, densityChange: +ratio.toFixed(3), predictedDecayKmDay: +predicted.toFixed(3), alongTrackKm24h: +err.toFixed(1),
        method: observed !== null && observed > 0.001 ? "Observed decay from GP mean-motion derivative, scaled by NRLMSIS 2.1 density change"
          : "No usable observed decay in the elements: modeled with Cd·A/m 0.01 m²/kg",
        confidence: w.confidence + (apNow === null ? "; current ap unavailable, quiet ap 7 used as today's reference" : ""),
      },
    };
  }).sort((a, b) => SORT[b.severity] - SORT[a.severity] || (b.launchNet ?? "").localeCompare(a.launchNet ?? ""));
}

type PeriodLike = {
  time: string; endTime: string; kind: string; confidence: string; kp: number | null; ap?: number | null;
  radioFlux: number | null; f81: number | null; radiationProbability?: number | null; radioProbability?: number | null;
};
/** Live/replay periods as a COA series (3-hour periods use Kp→ap; outlook days keep NOAA's daily Ap). */
export function seriesFromPeriods(periods: PeriodLike[]): SeriesRow[] {
  return periods.map(p => ({
    time: p.time, endTime: p.endTime, kind: p.kind, confidence: p.confidence, kp: p.kp,
    ap: p.ap ?? (p.kp !== null ? kpToAp(p.kp) : null), f107: p.radioFlux, f81: p.f81,
    radiationProbability: p.radiationProbability ?? null, radioProbability: p.radioProbability ?? null,
  }));
}
