import { cachedText } from "./disk-cache";
import { numeric, obj } from "./noaa";

const R_EARTH = 6378.137;
const MU = 398600.4418;

// Public CelesTrak GP element sets. CelesTrak refuses repeat downloads inside
// its two-hour update window, so groups are cached on disk for three hours.
const GROUPS = [
  { id: "stations", label: "Space stations", limit: 12 },
  { id: "gps-ops", label: "GPS constellation", limit: 40 },
  { id: "weather", label: "Weather satellites", limit: 30 },
  { id: "starlink", label: "Starlink (sample)", limit: 36 },
] as const;
const MAX_AGE = 3 * 3600 * 1000;

export type Regime = "LEO" | "MEO" | "GEO" | "HEO";
export type Satellite = {
  id: string; name: string; group: string; regime: Regime;
  perigeeKm: number; apogeeKm: number; inclination: number; synthetic: boolean;
  omm: Record<string, string | number>;
};
export type SatelliteSource = {
  id: string; name: string; url: string; status: "available" | "stale" | "unavailable";
  fetchedAt: string | null; observedAt: string | null; error: string | null;
};

export function orbitFromMeanMotion(meanMotionRevPerDay: number, eccentricity: number) {
  const n = (meanMotionRevPerDay * 2 * Math.PI) / 86400;
  const a = Math.cbrt(MU / (n * n));
  return { perigeeKm: a * (1 - eccentricity) - R_EARTH, apogeeKm: a * (1 + eccentricity) - R_EARTH };
}
export function regimeOf(perigeeKm: number, apogeeKm: number): Regime {
  if (apogeeKm < 2000) return "LEO";
  if (perigeeKm > 34000 && apogeeKm < 37500) return "GEO";
  if (perigeeKm > 2000 && apogeeKm < 34000) return "MEO";
  return "HEO";
}

const OMM_FIELDS = ["OBJECT_NAME", "OBJECT_ID", "EPOCH", "MEAN_MOTION", "ECCENTRICITY", "INCLINATION", "RA_OF_ASC_NODE",
  "ARG_OF_PERICENTER", "MEAN_ANOMALY", "EPHEMERIS_TYPE", "CLASSIFICATION_TYPE", "NORAD_CAT_ID", "ELEMENT_SET_NO",
  "REV_AT_EPOCH", "BSTAR", "MEAN_MOTION_DOT", "MEAN_MOTION_DDOT"];

export function parseGp(text: string, group: string, limit: number): Satellite[] {
  let rows: unknown;
  try { rows = JSON.parse(text); } catch { return []; }
  if (!Array.isArray(rows)) return [];
  const sats = rows.flatMap((raw): Satellite[] => {
    const r = obj(raw);
    const mm = numeric(r.MEAN_MOTION), ecc = numeric(r.ECCENTRICITY), inc = numeric(r.INCLINATION);
    if (mm === null || mm <= 0 || ecc === null || inc === null || !r.NORAD_CAT_ID || !r.EPOCH) return [];
    const { perigeeKm, apogeeKm } = orbitFromMeanMotion(mm, ecc);
    if (perigeeKm < 120) return [];
    const omm = Object.fromEntries(OMM_FIELDS.filter(k => r[k] !== undefined && r[k] !== null)
      .map(k => [k, r[k] as string | number]));
    return [{
      id: String(r.NORAD_CAT_ID), name: String(r.OBJECT_NAME ?? r.NORAD_CAT_ID).trim(), group,
      regime: regimeOf(perigeeKm, apogeeKm), perigeeKm: Math.round(perigeeKm), apogeeKm: Math.round(apogeeKm),
      inclination: inc, synthetic: false, omm,
    }];
  });
  if (sats.length <= limit) return sats;
  // Even sample across the group so large constellations stay representative.
  const step = sats.length / limit;
  return Array.from({ length: limit }, (_, i) => sats[Math.floor(i * step)]!);
}

/** A circular synthetic orbit (e.g. a historical deployment orbit) for replay scenarios. */
export function syntheticSatellite(id: string, name: string, altitudeKm: number, inclination: number, epoch: Date): Satellite {
  const a = R_EARTH + altitudeKm;
  const meanMotion = (Math.sqrt(MU / a ** 3) * 86400) / (2 * Math.PI);
  return {
    id, name, group: "Replay deployment (synthetic)", regime: "LEO", perigeeKm: altitudeKm, apogeeKm: altitudeKm,
    inclination, synthetic: true,
    omm: {
      OBJECT_NAME: name, OBJECT_ID: "SYNTHETIC", EPOCH: epoch.toISOString().replace("Z", ""), MEAN_MOTION: +meanMotion.toFixed(8),
      ECCENTRICITY: 0.0001, INCLINATION: inclination, RA_OF_ASC_NODE: 0, ARG_OF_PERICENTER: 0, MEAN_ANOMALY: 0,
      EPHEMERIS_TYPE: 0, CLASSIFICATION_TYPE: "U", NORAD_CAT_ID: 99999, ELEMENT_SET_NO: 999, REV_AT_EPOCH: 0,
      BSTAR: 0, MEAN_MOTION_DOT: 0, MEAN_MOTION_DDOT: 0,
    },
  };
}

let memo: { expires: number; value: { satellites: Satellite[]; sources: SatelliteSource[] } } | undefined;
let pending: Promise<{ satellites: Satellite[]; sources: SatelliteSource[] }> | undefined;

export async function getSatellites() {
  if (memo && Date.now() < memo.expires) return memo.value;
  if (pending) return pending;
  pending = (async () => {
    const results = await Promise.all(GROUPS.map(async g => {
      const url = `https://celestrak.org/NORAD/elements/gp.php?GROUP=${g.id}&FORMAT=JSON`;
      const r = await cachedText(`celestrak-${g.id}`, url, MAX_AGE);
      const sats = r.text ? parseGp(r.text, g.label, g.limit) : [];
      const source: SatelliteSource = {
        id: `celestrak-${g.id}`, name: `CelesTrak GP · ${g.label}`, url,
        status: !sats.length ? "unavailable" : r.stale ? "stale" : "available",
        fetchedAt: r.fetchedAt, observedAt: r.fetchedAt,
        error: !sats.length ? (r.error ?? "No usable element sets") : r.stale ? `Refresh failed (${r.error}); using last download` : null,
      };
      return { sats, source };
    }));
    const seen = new Set<string>();
    const satellites = results.flatMap(r => r.sats).filter(s => (seen.has(s.id) ? false : (seen.add(s.id), true)));
    const value = { satellites, sources: results.map(r => r.source) };
    memo = { expires: Date.now() + 10 * 60 * 1000, value };
    return value;
  })().finally(() => { pending = undefined; });
  return pending;
}
