import type { DragRef } from "@workspace/api-client-react";
import { SEV_HEX, type Sev } from "@/lib/sw";

const LEVEL_SEV: Sev[] = ["green", "yellow", "orange", "red"];

export function DragProfile({ drag, compact }: { drag: DragRef[]; compact?: boolean }) {
  if (!drag.length) {
    return <div className="text-[11px] text-muted-foreground sev-stripes rounded p-2" data-testid="drag-profile-empty">No drag profile for this period (F10.7 or Kp missing). Drag treated as unknown.</div>;
  }
  const scale = Math.max(4, ...drag.map((d) => d.densityRatio));
  return (
    <div className="space-y-1.5" data-testid="drag-profile">
      {!compact && <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Drag profile · density vs quiet reference</div>}
      {drag.map((d) => {
        const c = SEV_HEX[LEVEL_SEV[Math.max(0, Math.min(3, d.level))]];
        return (
          <div key={d.altitudeKm} className="grid grid-cols-[52px_1fr_auto] items-center gap-2 font-mono text-[11px]" data-testid={`row-drag-${d.altitudeKm}`}>
            <span className="text-muted-foreground">{d.altitudeKm} km</span>
            <div className="relative h-3.5 rounded-sm bg-background/60 border border-border overflow-hidden">
              <div className="absolute inset-y-0 left-0 transition-[width] duration-500" style={{ width: `${(d.densityRatio / scale) * 100}%`, background: `${c}aa` }} />
              <div className="absolute inset-y-0 border-l border-dashed border-foreground/40" style={{ left: `${(1 / scale) * 100}%` }} title="quiet reference" />
              <span className="absolute inset-y-0 left-1.5 flex items-center text-[10px] font-semibold">x{d.densityRatio.toFixed(2)}</span>
            </div>
            <span className="text-right whitespace-nowrap"><b style={{ color: c }}>{d.alongTrackKm24h.toFixed(1)}</b> km/24h <span className="text-muted-foreground">· {d.decayKmPerDay.toFixed(2)} km/d</span></span>
          </div>
        );
      })}
      <p className="text-[10px] text-muted-foreground leading-snug">Screening model: dashed line = quiet-time density. Along-track = error growth if a 24 h old element set is not updated. Decay = altitude loss rate. Not an orbit determination or reentry prediction.</p>
    </div>
  );
}
