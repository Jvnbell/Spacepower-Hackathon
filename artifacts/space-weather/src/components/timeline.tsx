import { useEffect, useRef, useState } from "react";
import { Pause, Play, SkipBack, SkipForward, Crosshair, Flag } from "lucide-react";
import type { Period } from "@workspace/api-client-react";
import { fmtDay, fmtUtc, kpSev, SEV_HEX, type Sev } from "@/lib/sw";

export type LaunchMarker = { index: number; label: string; sev: Sev; selected: boolean };

const G_BANDS = [
  { from: 0, to: 5, label: "G0", color: "hsl(152 50% 30% / .10)" },
  { from: 5, to: 6, label: "G1", color: "hsl(50 90% 50% / .12)" },
  { from: 6, to: 7, label: "G2", color: "hsl(38 92% 52% / .14)" },
  { from: 7, to: 8, label: "G3", color: "hsl(26 94% 54% / .17)" },
  { from: 8, to: 9, label: "G4", color: "hsl(356 80% 56% / .18)" },
  { from: 9, to: 9.5, label: "G5", color: "hsl(330 80% 50% / .24)" },
];
const MAX = 9.5;

export function Timeline({ periods, index, onChange, nowIndex, marker, flag, launches = [] }: { periods: Period[]; index: number; onChange: (i: number) => void; nowIndex: number; marker?: { index: number; label: string } | null; flag?: { index: number; label: string } | null; launches?: LaunchMarker[] }) {
  const [playing, setPlaying] = useState(false);
  const idxRef = useRef(index);
  idxRef.current = index;
  const changeRef = useRef(onChange);
  changeRef.current = onChange;

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      const next = idxRef.current + 1;
      if (next >= periods.length) {
        setPlaying(false);
        return;
      }
      changeRef.current(next);
    }, 650);
    return () => clearInterval(t);
  }, [playing, periods.length]);

  if (!periods.length) {
    return (
      <div className="panel p-5 text-sm text-muted-foreground" data-testid="timeline-empty">
        No forecast periods available from NOAA right now. Current conditions and alerts remain usable; the timeline will appear when the forecast feed returns.
      </div>
    );
  }

  const sel = periods[index];
  const launchesAt = new Map<number, LaunchMarker[]>();
  for (const l of launches) launchesAt.set(l.index, [...(launchesAt.get(l.index) ?? []), l]);
  const firstOutlook = periods.findIndex((p) => p.kind === "outlook");
  const btn = "h-8 w-8 grid place-items-center rounded-md border border-border hover:border-primary hover:text-primary transition-colors active:scale-95";

  return (
    <section className="panel p-3 sm:p-4" data-testid="panel-timeline">
      <div className="flex flex-wrap items-center gap-3 mb-3">
        <div className="flex items-center gap-1.5">
          <button className={btn} onClick={() => onChange(Math.max(0, index - 1))} aria-label="Previous period" data-testid="button-prev-period"><SkipBack className="h-3.5 w-3.5" /></button>
          <button
            className="h-8 px-3 flex items-center gap-1.5 rounded-md bg-primary text-primary-foreground font-display text-xs font-bold uppercase active:scale-95 transition-transform"
            onClick={() => {
              if (!playing && index >= periods.length - 1) onChange(0);
              setPlaying((p) => !p);
            }}
            data-testid="button-play"
          >
            {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />} {playing ? "Pause" : "Play"}
          </button>
          <button className={btn} onClick={() => onChange(Math.min(periods.length - 1, index + 1))} aria-label="Next period" data-testid="button-next-period"><SkipForward className="h-3.5 w-3.5" /></button>
          {nowIndex >= 0 && <button className={btn} onClick={() => onChange(nowIndex)} aria-label="Jump to now" title="Jump to current period" data-testid="button-now"><Crosshair className="h-3.5 w-3.5" /></button>}
          {marker && <button className={btn} onClick={() => onChange(marker.index)} aria-label="Jump to event marker" title={marker.label} data-testid="button-marker"><Flag className="h-3.5 w-3.5" /></button>}
        </div>
        <div className="font-mono text-xs" data-testid="text-selected-period">
          <span className="text-primary font-semibold">DAY {sel.day}</span> · {fmtUtc(sel.time)} → {fmtUtc(sel.endTime, false)}
        </div>
        {sel.kind === "replay" ? (
          <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded border border-dashed border-primary/60 text-primary">Replay · archived 3-hourly · hindsight</span>
        ) : sel.kind === "outlook" ? (
          <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded border border-dashed border-primary/60 text-primary">27-day outlook · lower confidence</span>
        ) : (
          <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded border border-accent/50 text-accent">3-day forecast</span>
        )}
        <div className="ml-auto text-[10px] uppercase tracking-[0.16em] text-muted-foreground hidden sm:block">Kp strip · G bands</div>
      </div>

      <div className="flex gap-2">
        <div className="relative w-7 shrink-0 h-28 text-[9px] font-mono text-muted-foreground">
          {G_BANDS.slice(1).map((b) => (
            <span title={`Kp ${b.from}`} key={b.label} className="absolute right-0 translate-y-1/2 whitespace-nowrap" style={{ bottom: `${(b.from / MAX) * 100}%` }}>{b.label}</span>
          ))}
          <span className="absolute right-0 bottom-0">G0</span>
        </div>
        <div className="relative flex-1 min-w-0">
          <div className="relative h-28 rounded overflow-hidden border border-border">
            {G_BANDS.map((b) => (
              <div key={b.label} className="absolute left-0 right-0 border-t border-border/50" style={{ bottom: `${(b.from / MAX) * 100}%`, height: `${((b.to - b.from) / MAX) * 100}%`, background: b.color }} />
            ))}
            <div className="absolute inset-0 flex items-end">
              {periods.map((p, i) => {
                const outlook = p.kind === "outlook";
                const dayStart = i > 0 && periods[i - 1].day !== p.day;
                const h = p.kp == null ? 0 : Math.max(3, (p.kp / MAX) * 100);
                return (
                  <button
                    key={p.time}
                    onClick={() => onChange(i)}
                    className={`group relative h-full flex items-end ${outlook ? "flex-[2]" : "flex-1"} ${dayStart ? "border-l border-foreground/15" : ""}`}
                    title={`Day ${p.day} ${fmtUtc(p.time)} · Kp ${p.kp ?? "N/A"}`}
                    data-testid={`bar-period-${i}`}
                  >
                    {i === index && <span className="absolute inset-0 bg-primary/15 border-x border-primary/60" />}
                    {p.kp == null && <span className="absolute bottom-1 left-1/2 -translate-x-1/2 text-[8px] font-mono text-muted-foreground">--</span>}
                    <span
                      className="relative mx-[1px] w-full rounded-t-sm transition-all duration-300 group-hover:brightness-125"
                      style={{
                        height: `${h}%`,
                        background: p.kp == null ? "transparent" : SEV_HEX[kpSev(p.kp)],
                        opacity: outlook ? 0.55 : 0.9,
                        backgroundImage: outlook && p.kp != null ? "repeating-linear-gradient(135deg, transparent 0 3px, hsl(222 47% 5% / .45) 3px 5px)" : undefined,
                      }}
                    />
                    {marker && i === marker.index && <span className="absolute inset-y-0 left-1/2 border-l-2 border-dashed border-[#e8eefc]/80 pointer-events-none" title={marker.label} />}
                    {flag && i === flag.index && <span className="absolute top-0 left-1/2 -translate-x-1/2 text-[8px] font-mono text-accent bg-background/80 px-0.5 rounded pointer-events-none">FLAG</span>}
                    {launchesAt.has(i) && (() => {
                      const ls = launchesAt.get(i)!;
                      const worst = ls.find((l) => l.selected) ?? ls[0]!;
                      return (
                        <span className="absolute bottom-0 left-1/2 -translate-x-1/2 pointer-events-none flex flex-col items-center" title={ls.map((l) => l.label).join("\n")} data-testid={`marker-launch-${i}`}>
                          <span className={`block w-0 h-0 border-x-[5px] border-x-transparent border-b-[8px] ${worst.selected ? "drop-shadow-[0_0_3px_#e8eefc]" : ""}`} style={{ borderBottomColor: worst.selected ? "#e8eefc" : SEV_HEX[worst.sev] }} />
                        </span>
                      );
                    })()}
                    {i === nowIndex && <span className="absolute -top-0 left-1/2 -translate-x-1/2 text-[8px] font-mono text-accent">NOW</span>}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex mt-1 text-[9px] font-mono text-muted-foreground">
            {periods.map((p, i) => (
              <div key={p.time} className={`${p.kind === "outlook" ? "flex-[2]" : "flex-1"} overflow-visible whitespace-nowrap`}>
                {(i === 0 || periods[i - 1].day !== p.day) && <span>{fmtDay(p.time)}</span>}
              </div>
            ))}
          </div>
          <input
            type="range"
            min={0}
            max={periods.length - 1}
            value={index}
            onChange={(e) => onChange(Number(e.target.value))}
            className="scrub mt-2"
            aria-label="Select forecast period"
            data-testid="input-period-slider"
          />
          {(marker || flag || launches.length > 0) && (
            <div className="mt-1 flex flex-wrap gap-x-4 text-[10px] font-mono text-muted-foreground">
              {marker && <span><span className="text-foreground">Dashed line</span> = {marker.label}</span>}
              {flag && <span><span className="text-accent">FLAG</span> = {flag.label}</span>}
              {launches.length > 0 && <span data-testid="text-launch-legend"><span className="text-foreground">▲</span> = launch window ({launches.length} in forecast; colour = drag screen, white = selected)</span>}
            </div>
          )}
          {firstOutlook > 0 && (
            <div className="mt-1 text-[10px] text-muted-foreground">
              3-hour steps for the first 3 UTC days (NOAA 3-day forecast). Days 4-10 are daily maximum Kp from the 27-day outlook (hatched, wider): lower confidence, planning use only. Lines mark G thresholds Kp5/6/7/8/9. Gaps (--) = no Kp provided; not interpolated.
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
