import { lazy, Suspense, useState } from "react";
import { Minus, Pause, Play, Plus, RotateCcw } from "lucide-react";
import type { GlobeCommand, GlobeProps, Layers } from "@/components/globe/earth-globe";
import { SEV_HEX, SEV_LABEL, fmtUtc, type Sev } from "@/lib/sw";

const EarthGlobe = lazy(() => import("@/components/globe/earth-globe"));

type Base = Omit<GlobeProps, "layers" | "autoRotate" | "command">;

const LAYERS: { key: keyof Layers; label: string; swatch: string }[] = [
  { key: "aurora", label: "Aurora (OVATION)", swatch: "#3cf0a0" },
  { key: "hf", label: "HF blackout (R)", swatch: "#ff6b1f" },
  { key: "polar", label: "Polar absorption (S)", swatch: "#bf59ff" },
  { key: "markers", label: "GPS / drag latitudes", swatch: "#f9d23c" },
  { key: "orbits", label: "LEO / MEO / GEO rings", swatch: "#8fb3ff" },
];

export function GlobePanel(props: Base & { auroraTime: string | null; selectedTime: string | null; schematic: boolean; rLevel: number | null; sLevel: number | null }) {
  const [layers, setLayers] = useState<Layers>({ aurora: true, hf: true, polar: true, markers: true, orbits: true });
  const [rotate, setRotate] = useState(true);
  const [command, setCommand] = useState<GlobeCommand | null>(null);
  const cmd = (type: GlobeCommand["type"]) => setCommand((c) => ({ type, n: (c?.n ?? 0) + 1 }));

  const ctrl = "h-8 w-8 grid place-items-center rounded-md border border-border bg-background/70 hover:border-primary hover:text-primary transition-colors active:scale-95";
  const sevDot = (s: Sev) => <span className="inline-block h-2 w-2 rounded-full" style={{ background: SEV_HEX[s] }} />;

  return (
    <section className="panel relative overflow-hidden h-[460px] sm:h-[540px] lg:h-full min-h-[460px]" data-testid="panel-globe">
      <div className="absolute inset-0">
        <Suspense fallback={<div className="h-full w-full grid place-items-center"><div className="skel h-64 w-64 rounded-full" /></div>}>
          <EarthGlobe {...props} layers={layers} autoRotate={rotate} command={command} />
        </Suspense>
      </div>

      <div className="absolute top-3 left-3 right-3 flex justify-between items-start gap-3 pointer-events-none">
        <div className="pointer-events-auto bg-background/75 backdrop-blur rounded-lg border border-border p-2 space-y-0.5 max-w-[220px]">
          <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground px-1 pb-1">Overlays</div>
          {LAYERS.map((l) => (
            <label key={l.key} className="flex items-center gap-2 px-1 py-1 rounded cursor-pointer hover:bg-muted text-xs select-none" data-testid={`toggle-layer-${l.key}`}>
              <input
                type="checkbox"
                checked={layers[l.key]}
                onChange={(e) => setLayers((s) => ({ ...s, [l.key]: e.target.checked }))}
                className="sr-only peer"
              />
              <span className="h-3 w-3 rounded-sm border border-border peer-checked:border-transparent transition-colors" style={{ background: layers[l.key] ? l.swatch : "transparent" }} />
              <span className={layers[l.key] ? "" : "text-muted-foreground line-through"}>{l.label}</span>
            </label>
          ))}
        </div>
        <div className="pointer-events-auto flex flex-col gap-1.5">
          <button className={ctrl} onClick={() => cmd("zoomIn")} aria-label="Zoom in" data-testid="button-zoom-in"><Plus className="h-4 w-4" /></button>
          <button className={ctrl} onClick={() => cmd("zoomOut")} aria-label="Zoom out" data-testid="button-zoom-out"><Minus className="h-4 w-4" /></button>
          <button className={ctrl} onClick={() => setRotate((r) => !r)} aria-label="Toggle rotation" data-testid="button-rotate">
            {rotate ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          </button>
          <button className={ctrl} onClick={() => cmd("reset")} aria-label="Reset view" data-testid="button-reset-view"><RotateCcw className="h-3.5 w-3.5" /></button>
        </div>
      </div>

      <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-end justify-between gap-2 pointer-events-none text-[11px]">
        <div className="pointer-events-auto bg-background/75 backdrop-blur rounded-lg border border-border px-3 py-2 font-mono space-y-0.5">
          <div><span className="text-muted-foreground">TERMINATOR</span> {fmtUtc(props.selectedTime)}</div>
          <div><span className="text-muted-foreground">AURORA SNAPSHOT</span> {fmtUtc(props.auroraTime)} <span className="text-muted-foreground">(latest, not forecast)</span></div>
          {props.schematic && <div className="text-primary">DASHED AMBER = SCHEMATIC Kp boundary, not a forecast</div>}
          <div className="text-muted-foreground">HF R{props.rLevel ?? "?"} · Polar S{props.sLevel ?? "?"}{props.rLevel == null || props.sLevel == null ? " · ? = not provided, not drawn" : ""}</div>
        </div>
        <div className="pointer-events-auto bg-background/75 backdrop-blur rounded-lg border border-border px-3 py-2 space-y-1">
          <div className="flex items-center gap-2">{sevDot(props.gpsSev)} GPS/PNT scintillation lat (±15°, ±62°) · {SEV_LABEL[props.gpsSev]}</div>
          <div className="flex items-center gap-2">{sevDot(props.dragSev)} Drag heating lat (±72°) · {SEV_LABEL[props.dragSev]}</div>
          <div className="flex items-center gap-2">
            {sevDot(props.orbitSev.leo)} LEO {sevDot(props.orbitSev.meo)} MEO GPS {sevDot(props.orbitSev.geo)} GEO
            <span className="text-muted-foreground">radii compressed</span>
          </div>
        </div>
      </div>
      <div className="absolute top-3 left-1/2 -translate-x-1/2 hidden md:block text-[10px] uppercase tracking-[0.2em] text-muted-foreground bg-background/60 px-2 py-1 rounded pointer-events-none">
        Illustrative overlays · not operational products
      </div>
    </section>
  );
}
