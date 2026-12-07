import { json2satrec, propagate, gstime, eciToGeodetic, degreesLat, degreesLong } from "satellite.js";
import type { Exposure, Satellite } from "@workspace/api-client-react";
import { latLonToVec, SEV_RANK, type Sev } from "@/lib/sw";

export type SatRec = ReturnType<typeof json2satrec>;
export interface Geo { lat: number; lon: number; altKm: number }

export function buildRecs(sats: Satellite[]): Map<string, SatRec> {
  const m = new Map<string, SatRec>();
  for (const s of sats) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      m.set(s.id, json2satrec(s.omm as any));
    } catch {
      /* bad element set: satellite is simply not drawn */
    }
  }
  return m;
}

export function geoAt(rec: SatRec, date: Date): Geo | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pv = propagate(rec, date) as any;
    const p = pv?.position;
    if (!p || typeof p !== "object") return null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const g = eciToGeodetic(p as any, gstime(date));
    const lat = degreesLat(g.latitude);
    const lon = degreesLong(g.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(g.height)) return null;
    return { lat, lon, altKm: g.height };
  } catch {
    return null;
  }
}

/** True scale below 1000 km; compressed above so GPS/GEO fit the view. */
export function altRadius(altKm: number): number {
  const a = Math.max(0, altKm);
  if (a <= 1000) return 1 + a / 6371;
  return 1 + 1000 / 6371 + ((a - 1000) / 34786) * 1.45;
}

export function geoVec(g: Geo): [number, number, number] {
  return latLonToVec(g.lat, g.lon, altRadius(g.altKm));
}

/** One orbital period of positions, Earth-fixed (ground-track spiral). */
export function orbitTrack(rec: SatRec, sat: Satellite, at: Date): [number, number, number][] {
  const mm = Number(sat.omm.MEAN_MOTION);
  const minutes = Number.isFinite(mm) && mm > 0 ? Math.min(1440, 1440 / mm) : 95;
  const out: [number, number, number][] = [];
  const steps = 160;
  for (let i = 0; i <= steps; i++) {
    const g = geoAt(rec, new Date(at.getTime() + (i / steps) * minutes * 60000));
    if (g) out.push(geoVec(g));
  }
  return out;
}

export interface FleetRow {
  sat: Satellite;
  sev: Sev;
  driver: string;
  densityRatio: number | null;
  alongTrackKm24h: number | null;
}

export function fleetRows(sats: Satellite[], exposure: Exposure[], idx: number): FleetRow[] {
  const byId = new Map(exposure.map((e) => [e.satId, e]));
  const rows = sats.map<FleetRow>((sat) => {
    const e = byId.get(sat.id);
    return {
      sat,
      sev: (e?.severity[idx] as Sev | undefined) ?? "unknown",
      driver: e?.driver ?? "No exposure assessment",
      densityRatio: e?.densityRatio[idx] ?? null,
      alongTrackKm24h: e?.alongTrackKm24h[idx] ?? null,
    };
  });
  return rows.sort((a, b) => SEV_RANK[b.sev] - SEV_RANK[a.sev] || (b.alongTrackKm24h ?? -1) - (a.alongTrackKm24h ?? -1) || a.sat.name.localeCompare(b.sat.name));
}
