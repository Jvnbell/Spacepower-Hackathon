import type { Impact, ImpactSeverity, Period } from "@workspace/api-client-react";

export type Sev = ImpactSeverity;

export const SEV_HEX: Record<Sev, string> = {
  green: "#2fbf7a",
  yellow: "#f9d23c",
  orange: "#f7862a",
  red: "#ec3b4b",
  unknown: "#7a8296",
};

export const SEV_LABEL: Record<Sev, string> = {
  green: "Nominal",
  yellow: "Watch",
  orange: "Degraded",
  red: "Severe",
  unknown: "Unknown",
};

export const SEV_RANK: Record<Sev, number> = { unknown: -1, green: 0, yellow: 1, orange: 2, red: 3 };

/** Map a NOAA scale level to a severity; null stays unknown, never green. */
export function scaleSev(v: number | null | undefined): Sev {
  if (v == null || Number.isNaN(v)) return "unknown";
  if (v <= 0) return "green";
  if (v <= 2) return "yellow";
  if (v === 3) return "orange";
  return "red";
}

export function kpSev(kp: number | null | undefined): Sev {
  if (kp == null) return "unknown";
  if (kp < 3.5) return "green";
  if (kp < 4.5) return "yellow";
  if (kp < 6.5) return "orange";
  return "red";
}

export function maxSev(list: Sev[]): Sev {
  let best: Sev = "unknown";
  for (const s of list) if (SEV_RANK[s] > SEV_RANK[best]) best = s;
  return best;
}

/** Kp -> NOAA G scale in thirds: 5- (4.67) is G1; 9- (8.67) is G4; only 9o is G5. Mirrors the API's gFromKp. */
export function kpToG(kp: number): number {
  return kp < 4.5 ? 0 : kp < 5.5 ? 1 : kp < 6.5 ? 2 : kp < 7.5 ? 3 : kp < 8.84 ? 4 : 5;
}

export type ImpactId = "pnt" | "hf" | "satcom" | "drag" | "charging" | "radar";
export function impactSev(impacts: Impact[], id: ImpactId): Sev {
  return impacts.find((i) => i.id === id)?.severity ?? "unknown";
}

export function nearestPeriodIndex(periods: Period[], now = Date.now()): number {
  if (!periods.length) return 0;
  let best = 0;
  let bestD = Infinity;
  periods.forEach((p, i) => {
    const a = Date.parse(p.time);
    const b = Date.parse(p.endTime);
    if (now >= a && now < b) {
      bestD = -1;
      best = i;
      return;
    }
    if (bestD < 0) return;
    const d = Math.min(Math.abs(now - a), Math.abs(now - b));
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

const pad = (n: number) => String(n).padStart(2, "0");
const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

export function fmtUtc(iso: string | null | undefined, withDate = true): string {
  if (!iso) return "--";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "--";
  const t = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}Z`;
  return withDate ? `${pad(d.getUTCDate())} ${MON[d.getUTCMonth()]} ${t}` : t;
}

export function fmtDay(iso: string): string {
  const d = new Date(iso);
  return `${pad(d.getUTCDate())} ${MON[d.getUTCMonth()]}`;
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return "never";
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (Number.isNaN(s)) return "--";
  if (s < 60) return `${Math.max(s, 0)}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${(s / 3600).toFixed(1)}h ago`;
  return `${(s / 86400).toFixed(1)}d ago`;
}

export const fmtNum = (v: number | null | undefined, digits = 0, unit = "") =>
  v == null ? "N/A" : `${v.toFixed(digits)}${unit}`;

/** Approximate subsolar point (deg) for a UTC time. */
export function subsolar(date: Date): { lat: number; lon: number } {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const doy = (date.getTime() - start) / 86400000;
  const lat = -23.44 * Math.cos(((2 * Math.PI) / 365) * (doy + 10));
  const hours = date.getUTCHours() + date.getUTCMinutes() / 60;
  let lon = -15 * (hours - 12);
  if (lon < -180) lon += 360;
  return { lat, lon };
}

/** Matches THREE.SphereGeometry equirectangular UV layout. */
export function latLonToVec(lat: number, lon: number, r = 1): [number, number, number] {
  const u = (lon + 180) / 360;
  const phi = ((90 - lat) * Math.PI) / 180;
  const th = u * 2 * Math.PI;
  return [-Math.cos(th) * Math.sin(phi) * r, Math.cos(phi) * r, Math.sin(th) * Math.sin(phi) * r];
}
