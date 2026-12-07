import { cachedText } from "./disk-cache";
import { gFromKp, missionImpacts, dragProfile } from "./mission-impacts";
import { fleetExposure } from "./exposure";
import { getSatellites, syntheticSatellite, type Satellite } from "./satellites";
import { assessDrag, dragLevel } from "./thermosphere";
import { buildCoas, DEFAULT_EXPOSURE_H, type SeriesRow } from "./coa";

export const HISTORY_URL = "https://celestrak.org/SpaceData/SW-All.csv";
export const MAX_REPLAY_DAYS = 14;

export type DayRow = { date: string; kp: number[]; ap: number[]; f107: number | null; f81: number | null; observed: boolean };

/** Parse CelesTrak SW-All.csv: three-hourly Kp (×10) and ap, daily F10.7 and its trailing 81-day mean. */
export function parseHistory(text: string): Map<string, DayRow> {
  const lines = text.split(/\r?\n/);
  const header = lines[0]?.split(",") ?? [];
  const col = (name: string) => header.indexOf(name);
  const iDate = col("DATE"), iKp = col("KP1"), iAp = col("AP1"), iF = col("F10.7_OBS"), iF81 = col("F10.7_OBS_LAST81"), iType = col("F10.7_DATA_TYPE");
  const out = new Map<string, DayRow>();
  if ([iDate, iKp, iAp, iF].some(i => i < 0)) return out;
  for (const line of lines.slice(1)) {
    const c = line.split(",");
    const date = c[iDate];
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const kp = Array.from({ length: 8 }, (_, i) => Number(c[iKp + i]) / 10);
    const ap = Array.from({ length: 8 }, (_, i) => Number(c[iAp + i]));
    if (![...kp, ...ap].every(Number.isFinite) || c[iKp] === "") continue;
    const f = Number(c[iF]);
    const f81 = iF81 >= 0 ? Number(c[iF81]) : NaN;
    const type = iType >= 0 ? (c[iType] ?? "") : "OBS";
    // Predicted rows (PRD/PRM) are forecasts, not observations: never replay them.
    const observed = type === "OBS" || type === "INT";
    out.set(date, { date, kp, ap, f107: Number.isFinite(f) && f > 0 ? f : null, f81: Number.isFinite(f81) && f81 > 0 ? f81 : null, observed });
  }
  return out;
}

let memo: { expires: number; rows: Map<string, DayRow>; fetchedAt: string | null; stale: boolean; error: string | null } | undefined;
export async function getHistory() {
  if (memo && Date.now() < memo.expires) return memo;
  const r = await cachedText("celestrak-sw-all", HISTORY_URL, 24 * 3600 * 1000, 60000);
  const rows = r.text ? parseHistory(r.text) : new Map<string, DayRow>();
  memo = { expires: Date.now() + 3600 * 1000, rows, fetchedAt: r.fetchedAt, stale: r.stale, error: r.error };
  return memo;
}

export type ReplayEvent = {
  id: string; name: string; start: string; days: number; summary: string;
  marker: { time: string; label: string } | null;
  deployment: { name: string; altitudeKm: number; inclination: number } | null;
};
export const EVENTS: ReplayEvent[] = [
  {
    id: "starlink-2022", name: "Starlink Group 4-7 loss · Feb 2022", start: "2022-02-01", days: 6,
    summary: "A minor (G1–G2) storm raised thermospheric density while 49 Starlink satellites sat in a ~210 km deployment orbit. SpaceX reported up to 50% more drag; up to 40 satellites re-entered.",
    marker: { time: "2022-02-03T18:13:00Z", label: "Launch 18:13Z" },
    deployment: { name: "STARLINK G4-7 DEPLOYMENT (synthetic 210 km)", altitudeKm: 210, inclination: 53.2 },
  },
  {
    id: "gannon-2024", name: "Gannon storm · May 2024", start: "2024-05-09", days: 6,
    summary: "The strongest storm in two decades (G5, Kp 9). Widespread GNSS degradation, HF disruption and large LEO drag increases; thousands of satellites maneuvered.",
    marker: { time: "2024-05-10T17:00:00Z", label: "G5 reached ~17Z" }, deployment: null,
  },
  {
    id: "halloween-2003", name: "Halloween storms · Oct 2003", start: "2003-10-27", days: 7,
    summary: "Back-to-back X-class flares and G5 storms. Satellite anomalies, GPS errors, HF blackouts and loss of tracking for many LEO objects.",
    marker: { time: "2003-10-29T06:00:00Z", label: "First G5 ~06Z" }, deployment: null,
  },
  {
    id: "stpatricks-2015", name: "St. Patrick's Day storm · Mar 2015", start: "2015-03-16", days: 4,
    summary: "The strongest storm of solar cycle 24 (G4). Large ionospheric disturbances and increased LEO drag.",
    marker: null, deployment: null,
  },
];

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

export class ReplayError extends Error {}

export async function buildReplay(opts: { eventId?: string; start?: string; days?: number }) {
  const event = opts.eventId ? EVENTS.find(e => e.id === opts.eventId) : undefined;
  if (opts.eventId && !event) throw new ReplayError(`Unknown replay event "${opts.eventId}"`);
  const start = event?.start ?? opts.start;
  const days = event?.days ?? opts.days ?? 3;
  if (!start || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !Number.isFinite(Date.parse(start))) throw new ReplayError("Start date must be YYYY-MM-DD");
  if (!Number.isInteger(days) || days < 1 || days > MAX_REPLAY_DAYS) throw new ReplayError(`Days must be 1–${MAX_REPLAY_DAYS}`);
  const history = await getHistory();
  if (!history.rows.size) throw new ReplayError(`Historical archive unavailable (${history.error ?? "no data"})`);
  const rows = Array.from({ length: days }, (_, i) => history.rows.get(addDays(start, i)));
  const missing = rows.findIndex(r => !r || !r.observed);
  if (missing >= 0) throw new ReplayError(`No observed archive data for ${addDays(start, missing)}`);

  const periods = rows.flatMap((row, d) => row!.kp.map((kp, h) => {
    const time = new Date(Date.parse(`${row!.date}T00:00:00Z`) + h * 3 * 3600000).toISOString();
    const p = {
      time, endTime: new Date(Date.parse(time) + 3 * 3600000).toISOString(), day: d + 1, kind: "replay" as const,
      confidence: "ARCHIVED OBSERVATION · CelesTrak SW-All (GFZ Kp/ap, F10.7)",
      kp: +kp.toFixed(2), g: gFromKp(kp), s: null, r: null, ap: row!.ap[h]!, radioFlux: row!.f107, f81: row!.f81 ?? row!.f107,
      radiationProbability: null, radioProbability: null,
    };
    return { ...p, drag: dragProfile(p.kp, p.radioFlux, p.f81), impacts: missionImpacts(p) };
  }));

  const fleet = await getSatellites();
  const extra: Satellite[] = event?.deployment
    ? [syntheticSatellite("synthetic-deploy", event.deployment.name, event.deployment.altitudeKm, event.deployment.inclination, new Date())]
    : [];
  const satellites = [...extra, ...fleet.satellites];
  const exposure = fleetExposure(satellites, periods);

  // Key finding: lead time between the first deployment-orbit drag flag and the launch, or the storm peak otherwise.
  const peakIdx = periods.reduce((best, p, i) => ((p.kp ?? 0) > (periods[best]!.kp ?? 0) ? i : best), 0);
  const peak = periods[peakIdx]!;
  const atRisk = exposure.filter(e => e.severity[peakIdx] === "orange" || e.severity[peakIdx] === "red").length;
  let finding = `Peak Kp ${peak.kp?.toFixed(1)} (G${peak.g}) at ${peak.time.slice(0, 16).replace("T", " ")}Z. ` +
    `At the peak, ${atRisk} of ${satellites.length} satellites in today's sample fleet reach DEGRADED or SEVERE exposure.`;
  const ref400 = peak.drag.find(d => d.altitudeKm === 400);
  if (ref400) finding += ` Modeled 400 km density ×${ref400.densityRatio.toFixed(2)} vs quiet.`;
  let flag: { time: string; leadHours: number | null; g: number | null } | null = null;
  if (event?.deployment) {
    const dep = exposure[0]!;
    const i = dep.severity.findIndex(s => s === "orange" || s === "red");
    if (i >= 0) {
      const p = periods[i]!;
      const lead = event.marker ? (Date.parse(event.marker.time) - Date.parse(p.time)) / 3600000 : null;
      flag = { time: p.time, leadHours: lead !== null ? +lead.toFixed(1) : null, g: p.g };
      const d = assessDrag(event.deployment.altitudeKm, { kp: p.kp!, f107: p.radioFlux!, f81: p.f81! }, 0.02);
      finding = `${event.deployment.altitudeKm} km deployment orbit flagged ${dragLevel(d) >= 3 ? "SEVERE" : "DEGRADED"} drag at ${p.time.slice(11, 16)}Z on ${p.time.slice(0, 10)}` +
        (lead !== null ? `, ${lead >= 0 ? `${lead.toFixed(1)} h before launch` : `${(-lead).toFixed(1)} h after launch`}` : "") +
        ` (density ×${d.densityRatio.toFixed(2)} vs quiet). NOAA's scale level at that time was only G${p.g ?? "?"}: the impact on that orbit was larger than the headline scale suggests. ` + finding;
    }
  }
  // Hindsight COAs for a historical deployment: archived observations stand in for a perfect forecast.
  // The series runs a week past the event so slip options can be scored.
  let coa = null;
  if (event?.deployment && event.marker) {
    const series: SeriesRow[] = [];
    for (let d = 0; d < days + 7; d++) {
      const row = history.rows.get(addDays(start, d));
      if (!row || !row.observed) break;
      row.kp.forEach((kp, h) => {
        const time = new Date(Date.parse(`${row.date}T00:00:00Z`) + h * 3 * 3600000).toISOString();
        series.push({ time, endTime: new Date(Date.parse(time) + 3 * 3600000).toISOString(), kind: "replay",
          confidence: "Archived observation", kp, ap: row.ap[h]!, f107: row.f107, f81: row.f81 ?? row.f107 });
      });
    }
    coa = buildCoas({
      name: event.deployment.name, start: event.marker.time, altKm: event.deployment.altitudeKm, ballistic: 0.02,
      exposureH: DEFAULT_EXPOSURE_H, series,
      extraAssumptions: ["Hindsight replay: archived observed Kp/ap is used as a perfect forecast. A real decision would have used the NOAA forecast issued at the time.",
        `Reported ~${event.deployment.altitudeKm} km deployment orbit (synthetic circular, ${event.deployment.inclination}°).`],
    });
  }
  return {
    coa,
    id: event?.id ?? `custom-${start}-${days}`,
    name: event?.name ?? `Custom replay · ${start} (+${days} d)`,
    summary: event?.summary ?? "Archived three-hourly Kp/ap and daily F10.7 replayed through the same mission rules and drag model used for live assessment.",
    start, days, marker: event?.marker ?? null, finding, flag,
    periods, satellites: extra, exposure,
    source: { url: HISTORY_URL, fetchedAt: history.fetchedAt, stale: history.stale },
    limitations: "Archive provides Kp/ap and F10.7 only: no flare (R), proton (S), Dst or TEC data, so radiation and flare-driven lines rely on geomagnetic inputs. Satellites are today's sample fleet at current altitudes (\"what would this storm do to today's fleet\"), positions propagated to the present. Hindsight analysis, not a forecast that was available at the time.",
  };
}

export async function historyRange() {
  const h = await getHistory();
  const dates = [...h.rows.values()].filter(r => r.observed).map(r => r.date).sort();
  return { start: dates[0] ?? null, end: dates.at(-1) ?? null, maxDays: MAX_REPLAY_DAYS };
}
