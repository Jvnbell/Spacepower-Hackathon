import { useState } from "react";
import { Satellite as SatIcon } from "lucide-react";
import type { Period } from "@workspace/api-client-react";
import type { FleetRow } from "@/lib/sats";
import { SEV_HEX, SEV_LABEL, type Sev } from "@/lib/sw";
import { DragProfile } from "@/components/drag-profile";

const REGIMES = ["ALL", "LEO", "MEO", "GEO", "HEO"] as const;
const ORDER: Sev[] = ["red", "orange", "yellow", "green", "unknown"];

export function FleetPanel({ rows, selectedId, onSelect, period, loading, error }: { rows: FleetRow[]; selectedId: string | null; onSelect: (id: string) => void; period: Period | null; loading: boolean; error: boolean }) {
  const [reg, setReg] = useState<(typeof REGIMES)[number]>("ALL");
  const shown = reg === "ALL" ? rows : rows.filter((r) => r.sat.regime === reg);
  const counts = ORDER.map((s) => [s, rows.filter((r) => r.sev === s).length] as const);

  return (
    <section className="panel p-3 sm:p-4 grid xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-4" data-testid="panel-fleet">
      <div className="min-w-0 flex flex-col">
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <SatIcon className="h-4 w-4 text-primary" />
          <h2 className="font-display text-sm font-bold uppercase tracking-wide">Fleet exposure</h2>
          <span className="text-[10px] font-mono text-muted-foreground">{rows.length} tracked · ranked for selected period</span>
          <div className="ml-auto flex gap-1">
            {REGIMES.map((r) => (
              <button key={r} onClick={() => setReg(r)} className={`h-6 px-2 rounded text-[10px] font-mono border transition-colors ${reg === r ? "border-primary text-primary bg-primary/10" : "border-border text-muted-foreground hover:text-foreground"}`} data-testid={`filter-regime-${r}`}>{r}</button>
            ))}
          </div>
        </div>
        <div className="flex h-2 rounded-full overflow-hidden mb-2" data-testid="bar-fleet-severity">
          {counts.map(([s, n]) => n > 0 && <div key={s} title={`${SEV_LABEL[s]}: ${n}`} className={s === "unknown" ? "sev-stripes" : ""} style={{ flex: n, background: s === "unknown" ? undefined : SEV_HEX[s] }} />)}
        </div>
        <div className="flex flex-wrap gap-3 text-[10px] font-mono text-muted-foreground mb-2">
          {counts.map(([s, n]) => <span key={s}><span style={{ color: SEV_HEX[s] }}>{SEV_LABEL[s]}</span> {n}</span>)}
        </div>
        {loading && <div className="space-y-1.5">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="skel h-10" />)}</div>}
        {error && !rows.length && <div className="text-sm text-muted-foreground sev-stripes rounded p-3">Satellite catalog unavailable. Fleet exposure is unknown, not nominal.</div>}
        <div className="overflow-y-auto max-h-[380px] pr-1 space-y-1">
          {shown.map((r) => {
            const on = r.sat.id === selectedId;
            return (
              <button
                key={r.sat.id}
                onClick={() => onSelect(r.sat.id)}
                data-testid={`row-sat-${r.sat.id}`}
                className={`w-full text-left grid grid-cols-[4px_minmax(0,1fr)_auto] gap-2.5 rounded-md border px-0 py-1.5 pr-2.5 transition-colors ${on ? "border-primary bg-primary/10" : "border-border/60 bg-background/30 hover:border-border"}`}
              >
                <span className={`rounded-l ${r.sev === "unknown" ? "sev-stripes" : ""}`} style={{ background: r.sev === "unknown" ? undefined : SEV_HEX[r.sev] }} />
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 text-xs font-semibold truncate">
                    {r.sat.name}
                    {r.sat.synthetic && <span className="text-[9px] font-mono px-1 rounded border border-dashed border-accent/60 text-accent">SYNTHETIC</span>}
                  </span>
                  <span className="block text-[10px] text-muted-foreground truncate">{r.sat.regime} · {r.sat.group} · {r.driver}</span>
                </span>
                <span className="text-right font-mono text-[10px] leading-tight">
                  <span className="block" style={{ color: SEV_HEX[r.sev] }}>{SEV_LABEL[r.sev]}</span>
                  {r.densityRatio != null && <span className="block text-muted-foreground">x{r.densityRatio.toFixed(2)} · {r.alongTrackKm24h?.toFixed(1) ?? "N/A"} km</span>}
                </span>
              </button>
            );
          })}
          {!loading && shown.length === 0 && rows.length > 0 && <div className="text-xs text-muted-foreground p-3">No {reg} satellites in the sample fleet.</div>}
        </div>
      </div>
      <div className="min-w-0 xl:border-l xl:border-border xl:pl-4">
        <DragProfile drag={period?.drag ?? []} />
        <p className="text-[10px] text-muted-foreground mt-3 leading-snug">Ranking: severity, then along-track error. Density ratios apply to LEO only; MEO/GEO exposure is driven by radiation and charging rules. Positions are SGP4 from public CelesTrak element sets.</p>
      </div>
    </section>
  );
}
