import { useState } from "react";
import { ChevronDown, HelpCircle } from "lucide-react";
import type { Impact, Period } from "@workspace/api-client-react";
import { DecisionControl, type DecisionCtx } from "@/components/decisions";
import { DragProfile } from "@/components/drag-profile";
import { fmtNum, fmtUtc, scaleSev, SEV_HEX, SEV_LABEL } from "@/lib/sw";

function ImpactRow({ impact, i, drag, ctx }: { impact: Impact; i: number; drag: Period["drag"]; ctx: DecisionCtx }) {
  const [open, setOpen] = useState(false);
  const c = SEV_HEX[impact.severity];
  return (
    <div className="rise border border-border rounded-lg overflow-hidden bg-background/40" style={{ animationDelay: `${i * 45}ms` }} data-testid={`card-impact-${impact.id}`}>
      <div className="flex">
        <div className={`w-1.5 shrink-0 ${impact.severity === "unknown" ? "sev-stripes" : ""}`} style={{ background: impact.severity === "unknown" ? undefined : c }} />
        <div className="flex-1 p-3 min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="font-display font-semibold text-sm uppercase tracking-wide">{impact.name}</h3>
            <span
              className="ml-auto text-[10px] font-mono uppercase px-1.5 py-0.5 rounded"
              style={{ color: c, background: `${c}1f`, border: `1px solid ${c}55` }}
              data-testid={`status-impact-${impact.id}`}
            >
              {SEV_LABEL[impact.severity]}
            </span>
          </div>
          <p className="text-[13px] mt-1 leading-snug">{impact.summary}</p>
          <p className="text-[12px] mt-1.5 text-muted-foreground leading-snug">
            <span className="text-primary font-mono text-[10px] uppercase mr-1.5">Operator action</span>
            {impact.action}
          </p>
          <button onClick={() => setOpen((o) => !o)} className="mt-1.5 flex items-center gap-1 text-[11px] text-accent hover:underline" data-testid={`button-why-${impact.id}`} aria-expanded={open}>
            <HelpCircle className="h-3 w-3" /> Why?
            <ChevronDown className={`h-3 w-3 transition-transform ${open ? "rotate-180" : ""}`} />
          </button>
          <div className={`grid transition-all duration-300 ${open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}>
            <p className="overflow-hidden text-[12px] text-muted-foreground leading-snug pt-1">{impact.why}</p>
          </div>
          {impact.id === "drag" && (
            <div className="mt-2">
              <DragProfile drag={drag} compact />
            </div>
          )}
          <DecisionControl impact={impact} ctx={ctx} />
        </div>
      </div>
    </div>
  );
}

function Stat({ k, v, sev }: { k: string; v: string; sev?: string }) {
  return (
    <div className="px-2 py-1.5 rounded bg-background/50 border border-border">
      <div className="text-[9px] uppercase tracking-[0.14em] text-muted-foreground">{k}</div>
      <div className="font-mono text-sm font-semibold" style={{ color: sev }}>{v}</div>
    </div>
  );
}

const KIND: Record<string, { label: string; cls: string }> = {
  forecast: { label: "Forecast", cls: "border border-accent/50 text-accent" },
  outlook: { label: "Outlook", cls: "border border-dashed border-primary/60 text-primary" },
  replay: { label: "Replay · hindsight", cls: "border border-dashed border-primary/60 text-primary" },
  whatif: { label: "What-if · not a forecast", cls: "border border-dashed border-[#f9d23c]/60 text-[#f9d23c]" },
};

export function ImpactPanel({ period, ctx, emptyText }: { period: Period | null; ctx: Omit<DecisionCtx, "periodTime">; emptyText?: string }) {
  if (!period) {
    return (
      <section className="panel p-5 text-sm text-muted-foreground" data-testid="panel-impacts-empty">
        {emptyText ?? "Select a forecast period to see mission impacts. If none are listed, the NOAA forecast feed is currently unavailable."}
      </section>
    );
  }
  const lvl = (prefix: string, v: number | null) => (v == null ? "N/A" : `${prefix}${v}`);
  const col = (v: number | null) => (v == null ? "hsl(var(--muted-foreground))" : SEV_HEX[scaleSev(v)]);
  return (
    <section className="panel p-3 sm:p-4 flex flex-col min-h-0" data-testid="panel-impacts">
      <div className="flex items-start gap-2 mb-3">
        <div>
          <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Selected period impacts</div>
          <div className="font-display text-lg font-bold leading-tight">
            {period.kind === "whatif" ? "Scenario" : `Day ${period.day}`} · <span className="font-mono text-base">{fmtUtc(period.time)}</span>
          </div>
        </div>
        <div className="ml-auto text-right">
          <span className={`text-[10px] uppercase px-2 py-0.5 rounded ${KIND[period.kind]?.cls ?? KIND.forecast.cls}`} data-testid="badge-confidence">
            {KIND[period.kind]?.label ?? period.kind} · {period.confidence}
          </span>
        </div>
      </div>
      <div className="grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-3 xl:grid-cols-6 gap-1.5 mb-1.5">
        <Stat k="Kp" v={fmtNum(period.kp, 2)} />
        <Stat k="G scale" v={lvl("G", period.g)} sev={col(period.g)} />
        <Stat k="S scale" v={lvl("S", period.s)} sev={col(period.s)} />
        <Stat k="R scale" v={lvl("R", period.r)} sev={col(period.r)} />
        <Stat k="Ap" v={fmtNum(period.ap)} />
        <Stat k="F10.7" v={fmtNum(period.radioFlux)} />
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground mb-3 font-mono">
        <span>P(S1+ radiation storm): <b className="text-foreground">{fmtNum(period.radiationProbability, 0, "%")}</b></span>
        <span>P(R1-R2 radio blackout): <b className="text-foreground">{fmtNum(period.radioProbability, 0, "%")}</b></span>
        <span className="basis-full text-[10px] font-sans">Probabilities are NOAA likelihoods, not observed scale levels. N/A = not provided for this period; never extrapolated.</span>
      </div>
      <div className="space-y-2 overflow-y-auto pr-1 lg:max-h-[calc(100dvh-330px)]">
        {period.impacts.length === 0 ? (
          <div className="text-sm text-muted-foreground sev-stripes rounded p-4">No impact assessments returned for this period. Treat as unknown, not nominal.</div>
        ) : (
          period.impacts.map((im, i) => <ImpactRow key={`${period.time}-${im.id}`} impact={im} i={i} drag={period.drag} ctx={{ ...ctx, periodTime: period.time }} />)
        )}
      </div>
    </section>
  );
}
