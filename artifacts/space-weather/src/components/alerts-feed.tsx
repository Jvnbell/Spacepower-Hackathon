import { useState } from "react";
import { ChevronRight } from "lucide-react";
import type { Alert } from "@workspace/api-client-react";
import { ago, fmtUtc } from "@/lib/sw";

function headline(msg: string) {
  const line = msg.split("\n").map((l) => l.trim()).find((l) => /^(ALERT|WARNING|WATCH|SUMMARY|EXTENDED WARNING|CANCEL)/i.test(l));
  return line ?? msg.split("\n").find((l) => l.trim())?.trim() ?? "NOAA message";
}

function tone(h: string) {
  if (/^WARNING|^EXTENDED/i.test(h)) return "#f7862a";
  if (/^ALERT/i.test(h)) return "#ec3b4b";
  if (/^WATCH/i.test(h)) return "#f9d23c";
  return "#8fb3ff";
}

export function AlertsFeed({ alerts }: { alerts: Alert[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section className="panel p-3 sm:p-4" data-testid="panel-alerts">
      <div className="flex items-center mb-2">
        <h2 className="font-display text-sm font-bold uppercase tracking-wide">NOAA alerts feed</h2>
        <span className="ml-auto font-mono text-[11px] text-muted-foreground">{alerts.length} messages</span>
      </div>
      {alerts.length === 0 ? (
        <div className="text-sm text-muted-foreground border border-dashed border-border rounded p-4">No recent NOAA SWPC alerts, watches or warnings were returned.</div>
      ) : (
        <ul className="divide-y divide-border max-h-[380px] overflow-y-auto pr-1">
          {alerts.map((a) => {
            const h = headline(a.message);
            const isOpen = open === a.id;
            return (
              <li key={a.id} data-testid={`row-alert-${a.id}`}>
                <button onClick={() => setOpen(isOpen ? null : a.id)} className="w-full text-left flex items-start gap-2 py-2 hover:bg-muted/40 rounded px-1" aria-expanded={isOpen} data-testid={`button-alert-${a.id}`}>
                  <ChevronRight className={`h-3.5 w-3.5 mt-0.5 shrink-0 transition-transform ${isOpen ? "rotate-90" : ""}`} />
                  <span className="h-2 w-2 rounded-full mt-1.5 shrink-0" style={{ background: tone(h) }} />
                  <span className="flex-1 min-w-0 text-[13px] leading-snug">{h}</span>
                  <span className="font-mono text-[10px] text-muted-foreground shrink-0 text-right">{fmtUtc(a.issuedAt)}<br />{ago(a.issuedAt)}</span>
                </button>
                {isOpen && (
                  <pre className="rise whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-muted-foreground bg-background/60 border border-border rounded p-3 mb-2 ml-6">{a.message}</pre>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
