import { useState } from "react";
import { AlertTriangle, Flag, History, Loader2 } from "lucide-react";
import { useListReplayEvents, getListReplayEventsQueryKey, type GetReplayParams, type Replay } from "@workspace/api-client-react";
import { fmtDay, fmtUtc } from "@/lib/sw";

export function errText(err: unknown): string {
  const e = err as { data?: { error?: string } | null; message?: string } | null;
  return e?.data?.error ?? e?.message ?? "Replay request failed";
}

export function ReplayControls({
  params,
  onLoad,
  replay,
  loading,
  error,
}: {
  params: GetReplayParams | null;
  onLoad: (p: GetReplayParams) => void;
  replay: Replay | undefined;
  loading: boolean;
  error: unknown;
}) {
  const cat = useListReplayEvents({ query: { queryKey: getListReplayEventsQueryKey(), staleTime: 3600000 } });
  const range = cat.data?.range;
  const [start, setStart] = useState("");
  const [days, setDays] = useState(3);
  const minD = range?.start?.slice(0, 10);
  const maxD = range?.end?.slice(0, 10);
  const maxDays = range?.maxDays ?? 7;

  return (
    <section className="panel p-3 sm:p-4 space-y-3" data-testid="panel-replay">
      <div className="flex flex-wrap items-center gap-2">
        <History className="h-4 w-4 text-primary" />
        <span className="font-display text-sm font-bold uppercase tracking-wide">Historical replay</span>
        <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded border border-dashed border-primary/60 text-primary">Hindsight · archived observations</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {cat.isLoading && Array.from({ length: 4 }).map((_, i) => <div key={i} className="skel h-14 w-48" />)}
        {cat.isError && (
          <button onClick={() => cat.refetch()} className="text-xs text-destructive underline" data-testid="button-retry-events">Storm catalog unavailable. Retry</button>
        )}
        {cat.data?.events.map((ev) => {
          const on = params?.event === ev.id;
          return (
            <button
              key={ev.id}
              onClick={() => onLoad({ event: ev.id })}
              data-testid={`button-replay-event-${ev.id}`}
              title={ev.summary}
              className={`text-left rounded-lg border px-3 py-2 max-w-[260px] transition-colors ${on ? "border-primary bg-primary/10" : "border-border hover:border-primary/60 bg-background/40"}`}
            >
              <div className="font-display text-xs font-bold uppercase leading-tight">{ev.name}</div>
              <div className="font-mono text-[10px] text-muted-foreground mt-0.5">{fmtDay(ev.start)} · {ev.days}d{ev.marker ? ` · ${ev.marker.label}` : ""}</div>
            </button>
          );
        })}
        <form
          className="flex items-end gap-2 rounded-lg border border-dashed border-border px-3 py-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (start) onLoad({ start, days });
          }}
        >
          <label className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Custom start
            <input type="date" value={start} min={minD} max={maxD} onChange={(e) => setStart(e.target.value)} className="block mt-0.5 h-7 rounded border border-border bg-background px-1.5 font-mono text-xs text-foreground" data-testid="input-replay-start" />
          </label>
          <label className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Days
            <input type="number" min={1} max={maxDays} value={days} onChange={(e) => setDays(Math.max(1, Math.min(maxDays, Number(e.target.value) || 1)))} className="block mt-0.5 h-7 w-14 rounded border border-border bg-background px-1.5 font-mono text-xs text-foreground" data-testid="input-replay-days" />
          </label>
          <button type="submit" disabled={!start} className="h-7 px-3 rounded bg-primary text-primary-foreground font-display text-[11px] font-bold uppercase disabled:opacity-40" data-testid="button-replay-custom">Replay</button>
        </form>
      </div>
      {range && <div className="text-[10px] font-mono text-muted-foreground">Archive coverage {minD ?? "?"} to {maxD ?? "?"} · max {maxDays} days per window</div>}

      {!params && <div className="text-sm text-muted-foreground sev-stripes rounded p-3">Pick a storm or a custom window. The same mission rules, drag model and fleet run against archived 3-hourly data.</div>}
      {params && loading && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="state-replay-loading"><Loader2 className="h-4 w-4 animate-spin" /> Pulling archive and re-running mission rules...</div>
      )}
      {params && !loading && error != null && (
        <div className="flex items-center gap-2 text-sm text-destructive" data-testid="state-replay-error"><AlertTriangle className="h-4 w-4" /> {errText(error)}</div>
      )}
      {replay && !loading && (
        <div className="rise grid md:grid-cols-[1fr_auto] gap-3 border-l-2 border-primary pl-3" data-testid="card-replay-finding">
          <div>
            <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">{replay.name} · finding</div>
            <p className="font-display text-base sm:text-lg font-semibold leading-snug mt-0.5" data-testid="text-replay-finding">{replay.finding}</p>
            <p className="text-[12px] text-muted-foreground mt-1">{replay.summary}</p>
            <p className="text-[11px] text-muted-foreground mt-1.5"><span className="text-primary font-mono uppercase text-[10px] mr-1">Limitations</span>{replay.limitations}</p>
          </div>
          <div className="text-[11px] font-mono space-y-1 md:text-right">
            {replay.flag ? (
              <div className="flex md:justify-end items-center gap-1.5 text-accent" data-testid="text-replay-flag">
                <Flag className="h-3 w-3" /> First flag {fmtUtc(replay.flag.time)}
                {replay.flag.leadHours != null && <> · {replay.flag.leadHours.toFixed(1)} h lead</>}
                {replay.flag.g != null && <> · G{replay.flag.g}</>}
              </div>
            ) : (
              <div className="text-muted-foreground">No flag raised in window</div>
            )}
            {replay.marker && <div>Marker: {replay.marker.label} · {fmtUtc(replay.marker.time)}</div>}
            <div className="text-muted-foreground">Source {replay.source.stale ? "STALE " : ""}{fmtUtc(replay.source.fetchedAt)}</div>
          </div>
        </div>
      )}
    </section>
  );
}
