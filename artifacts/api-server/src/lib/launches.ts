import { cachedText } from "./disk-cache";
import { numeric, obj } from "./noaa";
import { orbitFromMeanMotion, type SatelliteSource } from "./satellites";

// Public launch schedule (Launch Library 2, The Space Devs) and objects launched in the
// last 30 days (CelesTrak GP). LL2's free tier allows ~15 requests/hour, so each list is
// cached on disk for an hour; CelesTrak refuses repeat downloads inside two hours, so
// its group is cached for three. A failed refresh serves the last good copy as stale.
const LL2 = "https://ll.thespacedevs.com/2.3.0";
const FEEDS = {
  upcoming: { key: "ll2-upcoming", name: "Launch Library 2 · upcoming launches", url: `${LL2}/launches/upcoming/?limit=50&mode=normal`, maxAge: 3600_000 },
  previous: { key: "ll2-previous", name: "Launch Library 2 · recent launches", url: `${LL2}/launches/previous/?limit=50&mode=normal`, maxAge: 3600_000 },
  recent: { key: "celestrak-last-30-days", name: "CelesTrak · objects launched in last 30 days", url: "https://celestrak.org/NORAD/elements/gp.php?GROUP=last-30-days&FORMAT=json", maxAge: 3 * 3600_000 },
} as const;

/** Assumed insertion orbit by LL2 orbit code (LL2 does not publish insertion altitude). Operators can override. */
const ORBIT_PROFILES: Record<string, { altKm: number | null; note: string }> = {
  VLEO: { altKm: 250, note: "Assumed 250 km circular insertion for VLEO (not published)" },
  LEO: { altKm: 400, note: "Assumed 400 km circular insertion for LEO (not published)" },
  ISS: { altKm: 400, note: "Assumed 400 km ISS rendezvous orbit" },
  SSO: { altKm: 500, note: "Assumed 500 km sun-synchronous insertion (not published)" },
  PO: { altKm: 500, note: "Assumed 500 km polar insertion (not published)" },
};
const NOT_DRAG = new Set(["GTO", "GEO", "Direct-GEO", "MEO", "HEO", "Sub", "TLI", "LO", "Helio-N/A", "Mars", "L1", "L2", "Elliptical"]);

export type Launch = {
  id: string; name: string; net: string; windowStart: string | null; windowEnd: string | null;
  status: string | null; netPrecision: string | null; dateFirm: boolean;
  provider: string | null; rocket: string | null; mission: string | null; missionType: string | null;
  orbit: string; pad: string | null; location: string | null; launchDesignator: string | null;
  insertionAltKm: number | null; dragRelevant: boolean; insertionNote: string; ballistic: number;
};

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);

export function normalizeLaunch(raw: unknown): Launch | null {
  const r = obj(raw);
  const id = str(r.id), name = str(r.name), net = str(r.net);
  if (!id || !name || !net || !Number.isFinite(Date.parse(net))) return null;
  const mission = obj(r.mission);
  const orbit = str(obj(mission.orbit).abbrev) ?? "N/A";
  const precision = obj(r.net_precision);
  const precisionAbbrev = str(precision.abbrev) ?? str(precision.name);
  let insertionAltKm: number | null, dragRelevant: boolean, insertionNote: string;
  if (NOT_DRAG.has(orbit)) {
    insertionAltKm = null; dragRelevant = false; insertionNote = `${orbit}: no extended low-altitude exposure after deployment`;
  } else if (ORBIT_PROFILES[orbit]) {
    ({ altKm: insertionAltKm, note: insertionNote } = ORBIT_PROFILES[orbit]!); dragRelevant = true;
  } else {
    insertionAltKm = 400; dragRelevant = true; insertionNote = "Orbit not published; assumed 400 km LEO (low confidence)";
  }
  if (/starlink/i.test(name) && !/starship/i.test(name)) {
    insertionAltKm = 280; insertionNote = "Assumed ~280 km Starlink insertion orbit before orbit raising";
  }
  const pad = obj(r.pad);
  return {
    id, name, net, windowStart: str(r.window_start), windowEnd: str(r.window_end),
    status: str(obj(r.status).abbrev), netPrecision: precisionAbbrev,
    dateFirm: precisionAbbrev === null || ["SEC", "MIN", "HR", "Second", "Minute", "Hour"].includes(precisionAbbrev),
    provider: str(obj(r.launch_service_provider).name), rocket: str(obj(obj(r.rocket).configuration).full_name),
    mission: str(mission.name), missionType: str(mission.type), orbit,
    pad: str(pad.name), location: str(obj(pad.location).name), launchDesignator: str(r.launch_designator),
    insertionAltKm, dragRelevant, insertionNote,
    ballistic: insertionAltKm !== null && insertionAltKm < 350 ? 0.02 : 0.01,
  };
}

export type RecentObject = {
  noradId: string; name: string; objectId: string; epoch: string; inclination: number;
  perigeeKm: number; apogeeKm: number; observedDecayKmDay: number | null;
};
export type RecentGroup = { designator: string; launch: Launch | null; objects: RecentObject[] };

/** Altitude loss rate from the GP mean-motion derivative (MEAN_MOTION_DOT is ṅ/2 in rev/day²). */
export function decayFromGp(meanMotion: number, meanMotionDot: number, perigeeKm: number, apogeeKm: number): number {
  const a = 6378.137 + (perigeeKm + apogeeKm) / 2;
  return (2 / 3) * a * (2 * meanMotionDot) / meanMotion;
}

export function groupRecent(gpText: string | null, previous: Launch[]): RecentGroup[] {
  let rows: unknown;
  try { rows = gpText ? JSON.parse(gpText) : []; } catch { rows = []; }
  if (!Array.isArray(rows)) return [];
  const byDesignator = new Map(previous.filter(l => l.launchDesignator).map(l => [l.launchDesignator!, l]));
  const groups = new Map<string, RecentGroup>();
  for (const raw of rows) {
    const r = obj(raw);
    const objectId = str(r.OBJECT_ID), mm = numeric(r.MEAN_MOTION), ecc = numeric(r.ECCENTRICITY), inc = numeric(r.INCLINATION);
    if (!objectId || mm === null || mm <= 0 || ecc === null || inc === null) continue;
    const { perigeeKm, apogeeKm } = orbitFromMeanMotion(mm, ecc);
    const mmdot = numeric(r.MEAN_MOTION_DOT);
    const designator = objectId.slice(0, 8);
    const g = groups.get(designator) ?? { designator, launch: byDesignator.get(designator) ?? null, objects: [] };
    g.objects.push({
      noradId: String(r.NORAD_CAT_ID ?? objectId), name: String(r.OBJECT_NAME ?? objectId).trim(), objectId,
      epoch: String(r.EPOCH ?? ""), inclination: inc, perigeeKm: Math.round(perigeeKm), apogeeKm: Math.round(apogeeKm),
      observedDecayKmDay: mmdot !== null && mmdot > 0 ? +decayFromGp(mm, mmdot, perigeeKm, apogeeKm).toFixed(3) : null,
    });
    groups.set(designator, g);
  }
  for (const g of groups.values()) g.objects.sort((a, b) => a.perigeeKm - b.perigeeKm);
  return [...groups.values()].sort((a, b) => b.designator.localeCompare(a.designator));
}

function launchList(text: string | null): Launch[] {
  try {
    const results = text ? obj(JSON.parse(text)).results : null;
    return Array.isArray(results) ? results.map(normalizeLaunch).filter((l): l is Launch => l !== null) : [];
  } catch { return []; }
}

let memo: { expires: number; value: Awaited<ReturnType<typeof load>> } | undefined;
async function load() {
  const [up, prev, recent] = await Promise.all([FEEDS.upcoming, FEEDS.previous, FEEDS.recent]
    .map(f => cachedText(f.key, f.url, f.maxAge, 30000)));
  const sources: SatelliteSource[] = ([[FEEDS.upcoming, up], [FEEDS.previous, prev], [FEEDS.recent, recent]] as const).map(([f, r]) => ({
    id: f.key, name: f.name, url: f.url,
    status: r!.text === null ? "unavailable" : r!.stale ? "stale" : "available",
    fetchedAt: r!.fetchedAt, observedAt: r!.fetchedAt, error: r!.error,
  }));
  const previous = launchList(prev!.text);
  return {
    // LL2 "upcoming" keeps launches for a while after lift-off; those belong to the recent-objects view.
    upcoming: launchList(up!.text).filter(l => !["Success", "Failure", "Partial Failure"].includes(l.status ?? "")),
    previous, recent: groupRecent(recent!.text, previous), sources,
  };
}

export async function getLaunchData() {
  if (memo && Date.now() < memo.expires) return memo.value;
  const value = await load();
  memo = { expires: Date.now() + 5 * 60_000, value };
  return value;
}
