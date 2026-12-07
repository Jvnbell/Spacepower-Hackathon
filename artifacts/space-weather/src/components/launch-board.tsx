import { useState } from "react";
import { CalendarClock, Orbit } from "lucide-react";
import type { LaunchBoard as Board, LaunchRow, RecentRisk } from "@workspace/api-client-react";
import { ago, fmtUtc, SEV_HEX, SEV_LABEL } from "@/lib/sw";

const FILTERS = ["ALL", "IN FORECAST", "LEO"] as const;

function LevelChip({ row }: { row: LaunchRow }) {
  const assessed = row.assessment === "assessed";
  const c = assessed ? SEV_HEX[row.severity] : "#7a8296";
  const label = assessed ? SEV_LABEL[row.severity] : row.assessment === "beyond_horizon" ? "Beyond horizon" : row.assessment === "not_applicable" ? `${row.orbit} · n/a` : "Unknown";
  return (
    <span
      className={`text-[9px] font-mono uppercase px-1.5 py-0.5 rounded whitespace-nowrap ${row.assessment === "insufficient_data" ? "sev-stripes" : ""}`}
      style={{ color: c, background: `${c}1a`, border: `1px ${assessed ? "solid" : "dashed"} ${c}66` }}
      data-testid={`status-launch-${row.id}`}
    >
      {label}
    </span>
  );
}

export function LaunchBoardPanel({ board, loading, error, selectedId, onSelect }: { board: Board | undefined; loading: boolean; error: boolean; selectedId: string | null; onSelect: (id: string) => void }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("ALL");
  const launches = board?.launches ?? [];
  const shown = launches.filter((l) => (filter === "ALL" ? true : filter === "LEO" ? l.dragRelevant : l.assessment === "assessed"));
  const down = board?.sources.filter((s) => s.status !== "available") ?? [];

  return (
    <section className="panel p-3 sm:p-4 min-w-0 flex flex-col" data-testid="panel-launch-board">
      <div className="flex flex-wrap items-center gap-2 mb-1">
        <CalendarClock className="h-4 w-4 text-primary" />
        <h2 className="font-display text-sm font-bold uppercase tracking-wide">Launch board</h2>
        <span className="text-[10px] font-mono text-muted-foreground">{launches.length} upcoming · 72 h post-deploy drag screen</span>
        <div className="ml-auto flex gap-1">
          {FILTERS.map((f) => (
            <button key={f} onClick={() => setFilter(f)} className={`h-6 px-2 rounded text-[10px] font-mono border transition-colors ${filter === f ? "border-primary text-primary bg-primary/10" : "border-border text-muted-foreground hover:text-foreground"}`} data-testid={`filter-launch-${f.replace(" ", "-")}`}>
              {f}
            </button>
          ))}
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground mb-2">
        Launch Library 2 schedule. Forecast covers {board?.forecastEnd ? `to ${fmtUtc(board.forecastEnd)}` : "N/A"}; launches past it are shown, not assessed.
      </p>
      {down.length > 0 && (
        <div className="text-[11px] font-mono text-[#f9d23c] mb-2" data-testid="text-launch-sources">
          {down.map((s) => `${s.name}: ${s.status}${s.fetchedAt ? ` (copy from ${ago(s.fetchedAt)})` : ""}`).join(" · ")}
        </div>
      )}
      {loading && <div className="space-y-1.5">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="skel h-11" />)}</div>}
      {error && <div className="text-sm text-muted-foreground sev-stripes rounded p-3">Launch schedule unavailable. Launch risk is unknown, not nominal.</div>}
      {!loading && !error && launches.length === 0 && <div className="text-xs text-muted-foreground p-3 border border-dashed border-border rounded">No upcoming launches returned by Launch Library 2.</div>}
      <div className="overflow-y-auto max-h-[460px] pr-1 space-y-1">
        {shown.map((l) => {
          const on = l.id === selectedId;
          return (
            <button
              key={l.id}
              onClick={() => onSelect(l.id)}
              data-testid={`row-launch-${l.id}`}
              className={`w-full text-left grid grid-cols-[4px_minmax(0,1fr)_auto] gap-2.5 rounded-md border py-1.5 pr-2.5 transition-colors ${on ? "border-primary bg-primary/10" : "border-border/60 bg-background/30 hover:border-border"}`}
            >
              <span className={`rounded-l ${l.assessment === "insufficient_data" ? "sev-stripes" : ""}`} style={{ background: l.assessment === "assessed" ? SEV_HEX[l.severity] : "transparent", borderLeft: l.assessment === "assessed" ? undefined : "2px dashed #7a8296" }} />
              <span className="min-w-0">
                <span className="block text-xs font-semibold truncate">{l.name}</span>
                <span className="block text-[10px] text-muted-foreground truncate">
                  {fmtUtc(l.windowStart ?? l.net)}
                  {!l.dateFirm && l.netPrecision ? ` (±${l.netPrecision})` : ""} · {l.orbit}
                  {l.insertionAltKm != null ? ` · ${l.insertionAltKm} km` : ""} · {l.provider ?? "provider N/A"}
                </span>
              </span>
              <span className="text-right leading-tight">
                <LevelChip row={l} />
                {l.kpMax != null && <span className="block font-mono text-[9px] text-muted-foreground mt-0.5">peak Kp {l.kpMax.toFixed(1)}</span>}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function RecentRow({ r }: { r: RecentRisk }) {
  const c = SEV_HEX[r.severity];
  return (
    <li className="grid grid-cols-[4px_minmax(0,1fr)_auto] gap-2.5 rounded-md border border-border/60 bg-background/30 py-1.5 pr-2.5" data-testid={`row-recent-${r.designator}`}>
      <span className={`rounded-l ${r.severity === "unknown" ? "sev-stripes" : ""}`} style={{ background: r.severity === "unknown" ? undefined : c }} />
      <span className="min-w-0">
        <span className="block text-xs font-semibold truncate">
          {r.launchName} <span className="font-mono text-[10px] text-muted-foreground">{r.designator}</span>
        </span>
        <span className="block text-[10px] text-muted-foreground truncate">
          {r.objects} object{r.objects === 1 ? "" : "s"} · lowest {r.lowest.name} {r.lowest.perigeeKm}×{r.lowest.apogeeKm} km
          {r.lowest.observedDecayKmDay != null ? ` · observed decay ${r.lowest.observedDecayKmDay.toFixed(2)} km/d` : ""}
        </span>
        <span className="block text-[10px] truncate" title={r.action}>{r.action}</span>
      </span>
      <span className="text-right font-mono text-[10px] leading-tight">
        <span className="block" style={{ color: c }}>{r.reentering ? "Re-entering" : SEV_LABEL[r.severity]}</span>
        {r.forecast && <span className="block text-muted-foreground">x{r.forecast.densityChange.toFixed(2)} · {r.forecast.alongTrackKm24h.toFixed(1)} km</span>}
      </span>
    </li>
  );
}

export function RecentObjectsPanel({ board, loading, error }: { board: Board | undefined; loading: boolean; error: boolean }) {
  const recent = board?.recent ?? [];
  return (
    <section className="panel p-3 sm:p-4 min-w-0" data-testid="panel-recent-objects">
      <div className="flex flex-wrap items-center gap-2 mb-1">
        <Orbit className="h-4 w-4 text-primary" />
        <h2 className="font-display text-sm font-bold uppercase tracking-wide">Recently launched objects</h2>
        <span className="text-[10px] font-mono text-muted-foreground">{recent.length} launches · last 30 days · next 72 h vs today</span>
      </div>
      <p className="text-[11px] text-muted-foreground mb-2">CelesTrak last-30-days elements grouped by launch. The lowest-perigee object is screened: its observed decay is scaled by the forecast NRLMSIS 2.1 density change.</p>
      {loading && <div className="space-y-1.5">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="skel h-12" />)}</div>}
      {error && <div className="text-sm text-muted-foreground sev-stripes rounded p-3">Recent-object list unavailable. Their risk is unknown, not nominal.</div>}
      {!loading && !error && recent.length === 0 && <div className="text-xs text-muted-foreground p-3 border border-dashed border-border rounded">No recently launched objects returned by CelesTrak.</div>}
      <ul className="overflow-y-auto max-h-[360px] pr-1 space-y-1">{recent.map((r) => <RecentRow key={r.designator} r={r} />)}</ul>
      {board && board.notes.length > 0 && <p className="text-[10px] text-muted-foreground mt-2 leading-snug">{board.notes.join(" ")}</p>}
    </section>
  );
}
