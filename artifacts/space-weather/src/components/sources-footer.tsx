import { ExternalLink, ShieldAlert } from "lucide-react";
import type { Source } from "@workspace/api-client-react";
import { ago, fmtUtc } from "@/lib/sw";

const STATUS = {
  available: { c: "#2fbf7a", l: "Live" },
  stale: { c: "#f9d23c", l: "Stale" },
  unavailable: { c: "#ec3b4b", l: "Down" },
} as const;

export function SourcesFooter({ sources, disclaimer, scalesUrl, generatedAt, cacheSeconds }: { sources: Source[]; disclaimer: string; scalesUrl: string; generatedAt: string; cacheSeconds: number }) {
  return (
    <footer className="space-y-3" data-testid="footer-sources">
      <section className="panel p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <h2 className="font-display text-sm font-bold uppercase tracking-wide">Data freshness and sources</h2>
          <span className="ml-auto font-mono text-[11px] text-muted-foreground">Generated {fmtUtc(generatedAt)} · cache {cacheSeconds}s · auto-refresh 3 min</span>
        </div>
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-2">
          {sources.map((s) => (
            <a key={s.id} href={s.url} target="_blank" rel="noreferrer" className="group border border-border rounded-md p-2.5 hover:border-primary/60 transition-colors" data-testid={`link-source-${s.id}`}>
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full" style={{ background: STATUS[s.status].c }} />
                <span className="text-[13px] font-medium truncate">{s.name}</span>
                <span className="ml-auto text-[10px] font-mono uppercase" style={{ color: STATUS[s.status].c }} data-testid={`status-source-${s.id}`}>{STATUS[s.status].l}</span>
                <ExternalLink className="h-3 w-3 text-muted-foreground group-hover:text-primary" />
              </div>
              <div className="font-mono text-[10px] text-muted-foreground mt-1">
                fetched {ago(s.fetchedAt)} · observed {fmtUtc(s.observedAt)}
              </div>
              {s.error && <div className="text-[11px] text-destructive mt-1 line-clamp-2">{s.error}</div>}
            </a>
          ))}
        </div>
      </section>
      <div className="flex gap-3 items-start text-[12px] text-muted-foreground border border-primary/30 bg-primary/5 rounded-lg p-3">
        <ShieldAlert className="h-4 w-4 text-primary shrink-0 mt-0.5" />
        <p className="leading-snug">
          <b className="text-foreground">Non-operational decision support. Human in the loop.</b> {disclaimer} Globe overlays are illustrative geometry, not NOAA products. Aurora shows the latest OVATION snapshot only. See{" "}
          <a href={scalesUrl} target="_blank" rel="noreferrer" className="text-primary underline" data-testid="link-noaa-scales">NOAA Space Weather Scales</a>.
        </p>
      </div>
    </footer>
  );
}
