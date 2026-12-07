import type { CoaResult, Conditions, Period, Tec } from "@workspace/api-client-react";
import type { FleetRow } from "@/lib/sats";
import { fmtNum, fmtUtc, SEV_LABEL } from "@/lib/sw";

export type Mode = "live" | "replay" | "whatif";

export interface BriefInput {
  mode: Mode;
  scenario: string;
  period: Period | null;
  current: Conditions | null;
  tec: Tec | null;
  fleet: FleetRow[];
  operator: string;
  finding?: string | null;
  limitations?: string | null;
  coa?: { result: CoaResult; label: string } | null;
}

const MODE_LABEL: Record<Mode, string> = {
  live: "LIVE FORECAST",
  replay: "HISTORICAL REPLAY (HINDSIGHT, NOT A FORECAST)",
  whatif: "WHAT-IF (OPERATOR-ENTERED CONDITIONS, NOT A FORECAST)",
};

const rule = "-".repeat(64);
const lvl = (p: string, v: number | null | undefined) => (v == null ? `${p}? (N/A)` : `${p}${v}`);

export function buildBrief(b: BriefInput): string {
  const L: string[] = [];
  const p = b.period;
  L.push("UNCLASSIFIED", "", "SPACE WEATHER MISSION IMPACT BRIEF");
  L.push(`MODE:      ${MODE_LABEL[b.mode]}`);
  L.push(`SCENARIO:  ${b.scenario}`);
  if (p) L.push(`PERIOD:    Day ${p.day}  ${fmtUtc(p.time)} to ${fmtUtc(p.endTime)}  (${p.kind}, confidence ${p.confidence})`);
  else L.push("PERIOD:    none selected / no data");
  L.push(`PREPARED:  ${fmtUtc(new Date().toISOString())} by ${b.operator || "unassigned operator"}`);
  if (b.finding) L.push("", `FINDING:   ${b.finding}`);
  L.push(rule, "PERIOD CONDITIONS");
  if (p) {
    L.push(`  Kp ${fmtNum(p.kp, 2)}   ${lvl("G", p.g)}   ${lvl("S", p.s)}   ${lvl("R", p.r)}   Ap ${fmtNum(p.ap)}   F10.7 ${fmtNum(p.radioFlux)}   F81 ${fmtNum(p.f81)}`);
    L.push(`  P(S1+) ${fmtNum(p.radiationProbability, 0, "%")}   P(R1-R2) ${fmtNum(p.radioProbability, 0, "%")}`);
  }
  if (b.mode === "live" && b.current) {
    const c = b.current;
    L.push(rule, `OBSERVED NOW (${fmtUtc(c.time)})`);
    L.push(`  Kp ${fmtNum(c.kp, 2)}  Dst ${fmtNum(c.dst, 0, " nT")} (24h min ${fmtNum(c.dstMin24h, 0, " nT")})  F10.7 ${fmtNum(c.f107)}`);
    L.push(`  Solar wind ${fmtNum(c.windSpeed, 0, " km/s")}  Bz ${fmtNum(c.bz, 1, " nT")}  Density ${fmtNum(c.density, 1, " p/cc")}  Latest flare ${c.flareClass ?? "N/A"}`);
    L.push(`  Protons >=10 MeV ${fmtNum(c.protonFlux10MeV, 2, " pfu")}  Electrons >=2 MeV ${fmtNum(c.electronFlux2MeV, 0, " pfu")}${c.electronFlux2MeV != null && c.electronFlux2MeV >= 1000 ? "  ** GEO CHARGING ALERT THRESHOLD MET **" : ""}`);
    if (b.tec) L.push(`  GloTEC peak ${fmtNum(b.tec.peakTecu, 1, " TECU")} at ${b.tec.peakLat.toFixed(0)}, ${b.tec.peakLon.toFixed(0)}  median ${fmtNum(b.tec.medianTecu, 1)}  L1 delay ${fmtNum(b.tec.l1DelayM, 1, " m")}`);
    else L.push("  GloTEC: N/A");
  }
  L.push(rule, "MISSION LINES");
  if (!p || p.impacts.length === 0) L.push("  No assessments returned. Treat all lines as UNKNOWN, not nominal.");
  else
    for (const im of p.impacts) {
      L.push(`  [${SEV_LABEL[im.severity].toUpperCase().padEnd(8)}] ${im.name}`);
      L.push(`      ${im.summary}`);
      L.push(`      ACTION: ${im.action}`);
    }
  if (p?.drag.length) {
    L.push(rule, "DRAG SCREENING (screening model, not an orbit determination)");
    for (const d of p.drag) L.push(`  ${String(d.altitudeKm).padStart(4)} km  density x${d.densityRatio.toFixed(2)}  along-track ${d.alongTrackKm24h.toFixed(1)} km/24h  decay ${d.decayKmPerDay.toFixed(2)} km/day`);
  }
  if (b.coa) briefCoa(L, b.coa.result, b.coa.label);
  const top = b.fleet.filter((r) => r.sev !== "green").slice(0, 8);
  L.push(rule, `TOP EXPOSED SATELLITES (${b.fleet.length} tracked)`);
  if (!top.length) L.push("  No satellites above nominal for this period.");
  top.forEach((r, i) => {
    const extra = [r.densityRatio != null ? `density x${r.densityRatio.toFixed(2)}` : null, r.alongTrackKm24h != null ? `${r.alongTrackKm24h.toFixed(1)} km/24h` : null].filter(Boolean).join(", ");
    L.push(`  ${i + 1}. ${r.sat.name}${r.sat.synthetic ? " (synthetic)" : ""} [${r.sat.regime}] ${SEV_LABEL[r.sev].toUpperCase()} - ${r.driver}${extra ? ` (${extra})` : ""}`);
  });
  L.push(rule, "CAVEATS");
  L.push("  - Decision support only. Recommendations require human approval; nothing is executed by this tool.");
  L.push("  - Unknown or missing data is reported as UNKNOWN / N/A, never as nominal.");
  if (b.mode === "live") L.push("  - Days 1-3 from NOAA 3-day forecast; days 4-10 from the 27-day outlook (lower confidence, planning only).");
  if (b.mode === "replay") L.push("  - Replay applies today's rules to archived data in hindsight; it is not what forecasters knew at the time.");
  if (b.mode === "whatif") L.push("  - What-if conditions were entered by an operator. This is not a forecast.");
  L.push("  - Drag figures are a screening model; satellite positions are SGP4 from public element sets (today's fleet).");
  if (b.limitations) L.push(`  - ${b.limitations}`);
  L.push("", "UNCLASSIFIED");
  return L.join("\n");
}

function briefCoa(L: string[], c: CoaResult, label: string) {
  L.push(rule, `LAUNCH COURSES OF ACTION: ${label}`);
  L.push(`  ${c.name}  launch ${fmtUtc(c.start)}${c.status !== "not_applicable" ? `  insertion ${c.altKm} km  Cd*A/m ${c.ballistic} m2/kg  exposure ${c.exposureH} h` : ""}`);
  if (c.message) L.push(`  ${c.status.toUpperCase().replace("_", " ")}: ${c.message}`);
  for (const x of c.coas) {
    const tag = !x.feasible ? "N/A" : SEV_LABEL[x.severity].toUpperCase();
    L.push(`  ${x.recommended ? "*" : " "} ${x.id} [${tag.padEnd(8)}] ${x.title}${x.recommended ? "  << RECOMMENDED" : ""}`);
    L.push(`      ${x.summary}`);
    if (x.feasible) for (const t of x.tradeoffs) L.push(`      TRADEOFF: ${t}`);
  }
  for (const f of c.launchFactors) L.push(`  LAUNCH DAY: ${f}`);
  for (const a of c.assumptions) L.push(`  ASSUMPTION: ${a}`);
}
