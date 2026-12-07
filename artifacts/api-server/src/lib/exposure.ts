import { assessDrag, dragLevel } from "./thermosphere";
import { severity, type Severity } from "./mission-impacts";
import type { Satellite } from "./satellites";

type PeriodLike = {
  kp: number | null; radioFlux: number | null; f81: number | null;
  impacts: { id: string; severity: Severity }[];
};
export type Exposure = {
  satId: string; driver: string;
  severity: Severity[]; densityRatio: (number | null)[]; alongTrackKm24h: (number | null)[];
};

const RANK: Record<Severity, number> = { unknown: -1, green: 0, yellow: 1, orange: 2, red: 3 };
const worst = (list: Severity[]): Severity => list.reduce<Severity>((a, b) => (RANK[b] > RANK[a] ? b : a), "unknown");
const impact = (p: PeriodLike, id: string): Severity => p.impacts.find(i => i.id === id)?.severity ?? "unknown";

/**
 * Per-satellite exposure for every period. LEO uses modeled drag at the
 * satellite's perigee; MEO (GNSS) follows PNT; GEO follows charging and SATCOM.
 */
export function fleetExposure(satellites: Satellite[], periods: PeriodLike[]): Exposure[] {
  return satellites.map(sat => {
    if (sat.regime === "LEO") {
      const rows = periods.map(p => {
        if (p.kp === null || p.radioFlux === null) return { sev: "unknown" as Severity, ratio: null, err: null };
        const ballistic = sat.synthetic ? 0.02 : 0.01;
        const d = assessDrag(sat.perigeeKm, { kp: p.kp, f107: p.radioFlux, f81: p.f81 ?? p.radioFlux }, ballistic);
        return { sev: severity(dragLevel(d, sat.perigeeKm)), ratio: +d.densityRatio.toFixed(3), err: +d.alongTrackKm24h.toFixed(2) };
      });
      return {
        satId: sat.id, driver: `Modeled drag at ${sat.perigeeKm} km perigee`,
        severity: rows.map(r => r.sev), densityRatio: rows.map(r => r.ratio), alongTrackKm24h: rows.map(r => r.err),
      };
    }
    const driver = sat.regime === "MEO" ? "GNSS / PNT accuracy" : sat.regime === "GEO" ? "Charging and SATCOM" : "Charging and radiation";
    return {
      satId: sat.id, driver,
      severity: periods.map(p => sat.regime === "MEO" ? impact(p, "pnt")
        : sat.regime === "GEO" ? worst([impact(p, "charging"), impact(p, "satcom")]) : impact(p, "charging")),
      densityRatio: periods.map(() => null), alongTrackKm24h: periods.map(() => null),
    };
  });
}
