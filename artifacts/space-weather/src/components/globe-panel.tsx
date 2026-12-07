import { lazy, Suspense, useState, type ReactNode } from "react";
import { Minus, Pause, Play, Plus, RotateCcw } from "lucide-react";
import type { GlobeCommand, GlobeProps, Layers } from "@/components/globe/earth-globe";
import { SEV_HEX, SEV_LABEL, fmtUtc, type Sev } from "@/lib/sw";

const EarthGlobe = lazy(() => import("@/components/globe/earth-globe"));

type Base = Omit<GlobeProps, "layers" | "autoRotate" | "command">;

const LAYERS: { key: keyof Layers; label: string; swatch: string }[] = [
  { key: "sats", label: "Satellites (SGP4)", swatch: "#e8eefc" },
  { key: "tec", label: "Ionosphere TEC (GloTEC)", swatch: "#4fb4ff" },
  { key: "aurora", label: "Aurora (OVATION)", swatch: "#3cf0a0" },
  { key: "hf", label: "HF blackout (R)", swatch: "#ff6b1f" },
  { key: "polar", label: "Polar absorption (S)", swatch: "#bf59ff" },
  { key: "markers", label: "GPS / drag latitudes", swatch: "#f9d23c" },
  { key: "orbits", label: "Schematic regime rings", swatch: "#8fb3ff" },
];

export function GlobePanel(
  props: Base & {
    auroraTime: string | null;
    auroraNote: string | null;
    selectedTime: string | null;
    schematic: boolean;
    rLevel: number | null;
    sLevel: number | null;
    satTime: string;
    satLive: boolean;
    tecTime: string | null;
    detail: ReactNode;
  },
) {
  const [layers, setLayers] = useState<Layers>({ aurora: true, hf: true, polar: true, markers: false, orbits: false, sats: true, tec: false });
  const [rotate, setRotate] = useState(true);
  const [command, setCommand] = useState<GlobeCommand | null>(null);
  const cmd = (type: GlobeCommand["type"]) => setCommand((c) => ({ type, n: (c?.n ?? 0) + 1 }));
  const { auroraTime, auroraNote, selectedTime, schematic, rLevel, sLevel, satTime, satLive, tecTime, detail, ...globe } = props;

  const ctrl = "h-8 w-8 grid place-items-center rounded-md border border-border bg-background/70 hover:border-primary hover:text-primary transition-colors active:scale-95";
  const sevDot = (s: Sev) => <span className="inline-block h-2 w-2 rounded-full" style={{ background: SEV_HEX[s] }} />;

  return (
    <section className="panel relative overflow-hidden h-[480px] sm:h-[560px] lg:h-full min-h-[480px]" data-testid="panel-globe">
      <div className="absolute inset-0">
        <Suspense fallback={<div className="h-full w-full grid place-items-center"><div className="skel h-64 w-64 rounded-full" /></div>}>
          <EarthGlobe {...globe} aurora={auroraNote ? [] : globe.aurora} layers={layers} autoRotate={rotate} command={command} />
        </Suspense>
      </div>

      <div className="absolute top-3 left-3 right-3 flex justify-between items-start gap-3 pointer-events-none">
        <div className="pointer-events-auto bg-background/75 backdrop-blur rounded-lg border border-border p-2 space-y-0.5 max-w-[230px]">
          <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground px-1 pb-1">Layers</div>
          {LAYERS.map((l) => {
            const disabled = l.key === "tec" && !globe.tec;
            return (
              <label key={l.key} className={`flex items-center gap-2 px-1 py-1 rounded text-xs select-none ${disabled ? "opacity-40 cursor-not-allowed" : "cursor-pointer hover:bg-muted"}`} data-testid={`toggle-layer-${l.key}`} title={disabled ? "GloTEC map is live-only and currently unavailable for this view" : undefined}>
                <input type="checkbox" disabled={disabled} checked={layers[l.key] && !disabled} onChange={(e) => setLayers((s) => ({ ...s, [l.key]: e.target.checked }))} className="sr-only peer" />
                <span className="h-3 w-3 rounded-sm border border-border peer-checked:border-transparent transition-colors" style={{ background: layers[l.key] && !disabled ? l.swatch : "transparent" }} />
                <span className={layers[l.key] && !disabled ? "" : "text-muted-foreground line-through"}>{l.label}</span>
              </label>
            );
          })}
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

      {detail && <div className="absolute top-3 right-14 pointer-events-auto hidden sm:block">{detail}</div>}

      <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-end justify-between gap-2 pointer-events-none text-[11px]">
        <div className="pointer-events-auto bg-background/75 backdrop-blur rounded-lg border border-border px-3 py-2 font-mono space-y-0.5 max-w-full">
          <div><span className="text-muted-foreground">TERMINATOR</span> {fmtUtc(selectedTime)}</div>
          <div data-testid="text-sat-time"><span className="text-muted-foreground">SAT POSITIONS</span> {fmtUtc(satTime)} {satLive && <span className="text-accent">LIVE</span>}</div>
          {auroraNote ? (
            <div className="text-muted-foreground">{auroraNote}</div>
          ) : (
            <div><span className="text-muted-foreground">AURORA SNAPSHOT</span> {fmtUtc(auroraTime)} <span className="text-muted-foreground">(latest, not forecast)</span></div>
          )}
          {layers.tec && globe.tec && <div><span className="text-muted-foreground">GLOTEC MAP</span> {fmtUtc(tecTime)} <span className="text-muted-foreground">blue low, red high TEC</span></div>}
          {schematic && <div className="text-primary">DASHED AMBER = SCHEMATIC Kp boundary, not a forecast</div>}
          <div className="text-muted-foreground">HF R{rLevel ?? "?"} · Polar S{sLevel ?? "?"}{rLevel == null || sLevel == null ? " · ? = not provided, not drawn" : ""}</div>
        </div>
        <div className="pointer-events-auto bg-background/75 backdrop-blur rounded-lg border border-border px-3 py-2 space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            {(["green", "yellow", "orange", "red", "unknown"] as Sev[]).map((s) => <span key={s} className="flex items-center gap-1">{sevDot(s)}{SEV_LABEL[s]}</span>)}
          </div>
          <div className="text-muted-foreground">Dots = satellite exposure · wireframe = synthetic scenario orbit</div>
          <div className="text-muted-foreground">Altitude true to 1000 km, compressed above</div>
        </div>
      </div>
      <div className="absolute top-3 left-1/2 -translate-x-1/2 hidden xl:block text-[10px] uppercase tracking-[0.2em] text-muted-foreground bg-background/60 px-2 py-1 rounded pointer-events-none">
        Illustrative overlays · not operational products
      </div>
    </section>
  );
}
