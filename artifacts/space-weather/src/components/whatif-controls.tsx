import { useEffect, useRef, useState } from "react";
import { Loader2, SlidersHorizontal } from "lucide-react";
import { useRunWhatIf, type WhatIf, type WhatIfInput } from "@workspace/api-client-react";
import { kpSev, kpToG, scaleSev, SEV_HEX } from "@/lib/sw";

const PRESETS: { id: string; label: string; v: WhatIfInput }[] = [
  { id: "quiet", label: "Quiet", v: { kp: 2, f107: 95, r: 0, s: 0, electronFlux: null } },
  { id: "g3", label: "G3 storm", v: { kp: 7, f107: 160, r: 1, s: 1, electronFlux: null } },
  { id: "g5", label: "G5 / X-flare", v: { kp: 9, f107: 230, r: 3, s: 2, electronFlux: 4200 } },
  { id: "charging", label: "Electron surge", v: { kp: 4.33, f107: 120, r: 0, s: 0, electronFlux: 18500 } },
];

function Slider({ id, label, value, min, max, step, onChange, display, color }: { id: string; label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; display: string; color: string }) {
  return (
    <label className="block min-w-0">
      <div className="flex items-baseline justify-between">
        <span className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">{label}</span>
        <span className="font-mono text-sm font-semibold" style={{ color }}>{display}</span>
      </div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="scrub mt-1" data-testid={`input-whatif-${id}`} />
    </label>
  );
}

export function WhatIfControls({ onResult }: { onResult: (r: WhatIf | null) => void }) {
  const [v, setV] = useState<WhatIfInput>(PRESETS[1].v);
  const [useE, setUseE] = useState(false);
  const run = useRunWhatIf();
  const mutateRef = useRef(run.mutate);
  mutateRef.current = run.mutate;
  const resRef = useRef(onResult);
  resRef.current = onResult;
  const key = JSON.stringify({ ...v, electronFlux: useE ? v.electronFlux ?? 0 : null });

  useEffect(() => {
    const t = setTimeout(() => {
      mutateRef.current({ data: JSON.parse(key) as WhatIfInput }, { onSuccess: (r) => resRef.current(r) });
    }, 400);
    return () => clearTimeout(t);
  }, [key]);

  const set = (p: Partial<WhatIfInput>) => setV((s) => ({ ...s, ...p }));
  const ef = v.electronFlux ?? 0;

  return (
    <section className="panel p-3 sm:p-4" data-testid="panel-whatif">
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <SlidersHorizontal className="h-4 w-4 text-primary" />
        <span className="font-display text-sm font-bold uppercase tracking-wide">What-if conditions</span>
        <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded border border-dashed border-[#f9d23c]/60 text-[#f9d23c]">Operator-entered · not a forecast</span>
        {run.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
        {run.isError && <span className="text-[11px] text-destructive" data-testid="state-whatif-error">Assessment failed; previous result shown. Adjust a value to retry.</span>}
        <div className="ml-auto flex flex-wrap gap-1">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              onClick={() => {
                setV(p.v);
                setUseE(p.v.electronFlux != null);
              }}
              className="h-7 px-2.5 rounded border border-border hover:border-primary hover:text-primary text-[11px] font-mono uppercase transition-colors"
              data-testid={`button-preset-${p.id}`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-x-5 gap-y-3">
        <Slider id="kp" label={`Kp · G${kpToG(v.kp)}`} value={v.kp} min={0} max={9} step={0.33} onChange={(kp) => set({ kp })} display={v.kp.toFixed(2)} color={SEV_HEX[kpSev(v.kp)]} />
        <Slider id="f107" label="F10.7 (sfu)" value={v.f107} min={60} max={350} step={1} onChange={(f107) => set({ f107 })} display={String(v.f107)} color="hsl(var(--foreground))" />
        <Slider id="r" label="Radio blackout" value={v.r} min={0} max={5} step={1} onChange={(r) => set({ r })} display={`R${v.r}`} color={SEV_HEX[scaleSev(v.r)]} />
        <Slider id="s" label="Radiation storm" value={v.s} min={0} max={5} step={1} onChange={(s) => set({ s })} display={`S${v.s}`} color={SEV_HEX[scaleSev(v.s)]} />
        <div className="col-span-2 lg:col-span-1">
          <label className="flex items-center gap-2 text-[10px] uppercase tracking-[0.14em] text-muted-foreground cursor-pointer">
            <input type="checkbox" checked={useE} onChange={(e) => setUseE(e.target.checked)} className="accent-[hsl(var(--primary))]" data-testid="toggle-whatif-electron" />
            {"Electrons >=2 MeV (pfu)"}
          </label>
          {useE ? (
            <>
              <input type="range" min={0} max={50000} step={100} value={ef} onChange={(e) => set({ electronFlux: Number(e.target.value) })} className="scrub mt-1" data-testid="input-whatif-electron" />
              <div className="font-mono text-xs mt-0.5" style={{ color: ef >= 1000 ? SEV_HEX.orange : SEV_HEX.green }}>{ef.toLocaleString()} pfu {ef >= 1000 ? "· GEO charging alert level" : ""}</div>
            </>
          ) : (
            <div className="text-[11px] text-muted-foreground mt-1">Not entered: charging assessed as unknown, not nominal.</div>
          )}
        </div>
      </div>
    </section>
  );
}
