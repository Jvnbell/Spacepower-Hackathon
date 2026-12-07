import { FileText, History, Radio, SlidersHorizontal } from "lucide-react";
import type { Mode } from "@/lib/brief";

const MODES: { id: Mode; label: string; sub: string; Icon: typeof Radio }[] = [
  { id: "live", label: "Live", sub: "NOAA forecast · 10 days", Icon: Radio },
  { id: "replay", label: "Replay", sub: "Archived storms · hindsight", Icon: History },
  { id: "whatif", label: "What-if", sub: "Operator conditions · not a forecast", Icon: SlidersHorizontal },
];

export function ModeBar({ mode, onMode, onBrief }: { mode: Mode; onMode: (m: Mode) => void; onBrief: () => void }) {
  return (
    <div className="flex flex-wrap items-stretch gap-2" data-testid="bar-mode">
      <div className="flex flex-1 min-w-0 rounded-lg border border-border bg-card/60 p-1 gap-1" role="tablist">
        {MODES.map(({ id, label, sub, Icon }) => {
          const on = mode === id;
          return (
            <button
              key={id}
              role="tab"
              aria-selected={on}
              onClick={() => onMode(id)}
              data-testid={`tab-mode-${id}`}
              className={`flex-1 min-w-0 flex items-center gap-2.5 rounded-md px-3 py-1.5 text-left transition-colors ${on ? "bg-primary/15 border border-primary/50" : "border border-transparent hover:bg-muted"}`}
            >
              <Icon className={`h-4 w-4 shrink-0 ${on ? "text-primary" : "text-muted-foreground"}`} />
              <span className="min-w-0">
                <span className={`block font-display text-xs font-bold uppercase tracking-wider ${on ? "text-primary" : ""}`}>{label}</span>
                <span className="block text-[10px] text-muted-foreground truncate">{sub}</span>
              </span>
            </button>
          );
        })}
      </div>
      <button
        onClick={onBrief}
        data-testid="button-open-brief"
        className="flex items-center gap-2 px-4 rounded-lg border border-accent/50 text-accent hover:bg-accent/10 font-display text-xs font-bold uppercase tracking-wider transition-colors"
      >
        <FileText className="h-4 w-4" /> Mission brief
      </button>
    </div>
  );
}
