import { useEffect, useState } from "react";
import { ChevronDown, Loader2, Rocket, Star } from "lucide-react";
import type { Coa, CoaResult } from "@workspace/api-client-react";
import { DecisionControl, type DecisionCtx } from "@/components/decisions";
import { fmtUtc, SEV_HEX, SEV_LABEL } from "@/lib/sw";

export type CoaInputs = { altKm: number; ballistic: number; exposureH: number };

const STATUS_TEXT: Record<CoaResult["status"], string> = {
  assessed: "Assessed",
  beyond_horizon: "Beyond forecast horizon",
  insufficient_data: "Insufficient data",
  not_applicable: "Drag not applicable",
};

function Chip({ sev, label }: { sev: Coa["severity"]; label?: string }) {
  const c = SEV_HEX[sev];
  return (
    <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded whitespace-nowrap" style={{ color: c, background: `${c}1f`, border: `1px solid ${c}55` }}>
      {label ?? SEV_LABEL[sev]}
    </span>
  );
}

function CoaCard({ coa, ctx, scenarioKey }: { coa: Coa; ctx: DecisionCtx | null; scenarioKey: string }) {
  const [open, setOpen] = useState(coa.recommended);
  const e = coa.eval;
  return (
    <div className={`rounded-lg border overflow-hidden bg-background/40 ${coa.recommended ? "border-primary/70" : "border-border"} ${coa.feasible ? "" : "opacity-60"}`} data-testid={`card-coa-${coa.id}`}>
      <div className="flex">
        <div className={`w-1.5 shrink-0 ${coa.severity === "unknown" ? "sev-stripes" : ""}`} style={{ background: coa.severity === "unknown" ? undefined : SEV_HEX[coa.severity] }} />
        <div className="flex-1 p-3 min-w-0">
          <button className="w-full flex items-center gap-2 text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open} data-testid={`button-coa-${coa.id}`}>
            <span className="font-mono text-[10px] text-muted-foreground">{coa.id}</span>
            <h4 className="font-display font-semibold text-sm uppercase tracking-wide truncate">{coa.title}</h4>
            {coa.recommended && (
              <span className="flex items-center gap-1 text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-primary/15 text-primary border border-primary/50" data-testid={`status-recommended-${coa.id}`}>
                <Star className="h-3 w-3" /> Recommended
              </span>
            )}
            <span className="ml-auto flex items-center gap-1.5">
              {coa.feasible ? <Chip sev={coa.severity} /> : <span className="text-[10px] font-mono uppercase text-muted-foreground">n/a</span>}
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
            </span>
          </button>
          <p className="text-[12px] mt-1 leading-snug">{coa.summary}</p>
          {open && coa.feasible && (
            <div className="rise mt-2 space-y-2">
              {e && (
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 font-mono text-[10px]">
                  {[
                    ["Alt", `${e.altKm} km`],
                    ["Peak Kp", `${e.kpMax.toFixed(1)} G${e.g ?? "?"}`],
                    ["Density", `x${e.densityRatio.toFixed(2)}`],
                    ["Decay", `${e.decayKmPerDay.toFixed(1)} km/d`],
                    ["Track err", `${e.alongTrackKm24h.toFixed(1)} km`],
                    ["Lifetime", e.lifetimeDays != null ? `${e.lifetimeDays.toFixed(1)} d` : "> 1 yr"],
                  ].map(([k, v]) => (
                    <div key={k} className="px-1.5 py-1 rounded bg-background/60 border border-border">
                      <div className="text-[8px] uppercase tracking-[0.14em] text-muted-foreground">{k}</div>
                      <div className="font-semibold">{v}</div>
                    </div>
                  ))}
                </div>
              )}
              {coa.actions.length > 0 && (
                <div className="text-[12px]">
                  <span className="text-primary font-mono text-[10px] uppercase">Actions</span>
                  <ul className="list-disc pl-4 text-muted-foreground">{coa.actions.map((a) => <li key={a}>{a}</li>)}</ul>
                </div>
              )}
              {coa.tradeoffs.length > 0 && (
                <div className="text-[12px]">
                  <span className="text-accent font-mono text-[10px] uppercase">Tradeoffs</span>
                  <ul className="list-disc pl-4 text-muted-foreground">{coa.tradeoffs.map((a) => <li key={a}>{a}</li>)}</ul>
                </div>
              )}
              {e && <p className="text-[10px] text-muted-foreground font-mono">{e.confidence}</p>}
            </div>
          )}
          {ctx && coa.feasible && (
            <DecisionControl
              impact={{
                id: `coa-${scenarioKey}-${coa.id}`,
                name: `${coa.id} ${coa.title}`,
                severity: coa.severity,
                summary: coa.summary,
                action: [coa.summary, ...coa.actions].join(" "),
                why: coa.tradeoffs.join(" "),
              }}
              ctx={ctx}
            />
          )}
        </div>
      </div>
    </div>
  );
}

export function CoaPanel({
  result,
  title,
  ctx,
  scenarioKey,
  inputs,
  onInputs,
  loading,
  error,
  hindsight,
}: {
  result: CoaResult | null | undefined;
  title: string;
  ctx: DecisionCtx | null;
  scenarioKey: string;
  inputs?: CoaInputs | null;
  onInputs?: (v: CoaInputs) => void;
  loading?: boolean;
  error?: boolean;
  hindsight?: boolean;
}) {
  const [draft, setDraft] = useState<CoaInputs | null>(inputs ?? null);
  // Sync the draft only when the assessed inputs or the launch change, so unsubmitted edits survive unrelated re-renders.
  const inputsKey = inputs ? `${scenarioKey}|${inputs.altKm}|${inputs.ballistic}|${inputs.exposureH}` : `${scenarioKey}|none`;
  useEffect(() => setDraft(inputs ?? null), [inputsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const valid = draft && draft.altKm >= 150 && draft.altKm <= 1000 && draft.ballistic > 0 && draft.ballistic <= 0.2 && draft.exposureH >= 3 && draft.exposureH <= 240;

  return (
    <section className="panel p-3 sm:p-4 min-w-0" data-testid="panel-coa">
      <div className="flex flex-wrap items-center gap-2 mb-1">
        <Rocket className="h-4 w-4 text-primary" />
        <h2 className="font-display text-sm font-bold uppercase tracking-wide">Courses of action</h2>
        {hindsight && <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded border border-dashed border-primary/60 text-primary">Hindsight</span>}
        {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
        {result && <span className="ml-auto text-[10px] font-mono text-muted-foreground">{STATUS_TEXT[result.status]}</span>}
      </div>
      <div className="text-xs font-semibold truncate" data-testid="text-coa-title">{title}</div>
      {result && <div className="text-[11px] font-mono text-muted-foreground mb-2">Launch {fmtUtc(result.start)}{result.status !== "not_applicable" ? ` · ${result.altKm} km · Cd·A/m ${result.ballistic} · ${result.exposureH} h exposure` : ""}</div>}

      {onInputs && draft && (
        <form
          className="grid grid-cols-[1fr_1fr_1fr_auto] gap-1.5 items-end mb-3"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (valid) onInputs(draft);
          }}
          data-testid="form-coa-inputs"
        >
          {([
            ["altKm", "Insertion km", 150, 1000, 10],
            ["ballistic", "Cd·A/m m²/kg", 0.001, 0.2, 0.001],
            ["exposureH", "Exposure h", 3, 240, 3],
          ] as const).map(([k, label, min, max, step]) => (
            <label key={k} className="text-[9px] uppercase tracking-[0.14em] text-muted-foreground">
              {label}
              <input
                type="number"
                min={min}
                max={max}
                step={step}
                value={Number.isFinite(draft[k]) ? draft[k] : ""}
                onChange={(ev) => setDraft({ ...draft, [k]: ev.target.value === "" ? NaN : Number(ev.target.value) })}
                className="mt-0.5 w-full h-7 rounded border border-border bg-background px-2 text-xs font-mono text-foreground normal-case tracking-normal"
                data-testid={`input-coa-${k}`}
              />
            </label>
          ))}
          <button type="submit" disabled={!valid || loading} className="h-7 px-3 rounded bg-primary text-primary-foreground text-[10px] font-display font-bold uppercase disabled:opacity-40" data-testid="button-coa-assess">
            Assess
          </button>
        </form>
      )}

      {error && <div className="text-sm text-muted-foreground sev-stripes rounded p-3">COA assessment failed. Drag risk for this launch is unknown, not nominal.</div>}
      {!result && !error && loading && <div className="space-y-2">{Array.from({ length: 3 }).map((_, i) => <div key={i} className="skel h-16" />)}</div>}
      {!result && !error && !loading && <div className="text-xs text-muted-foreground p-3 border border-dashed border-border rounded">Select a launch to build courses of action.</div>}

      {result && (
        <div className="space-y-2">
          {result.message && (
            <div className={`text-[12px] rounded p-2.5 border ${result.status === "insufficient_data" ? "sev-stripes border-border" : "border-dashed border-border text-muted-foreground"}`} data-testid="text-coa-message">
              {result.message}
            </div>
          )}
          {result.coas.map((c) => <CoaCard key={c.id} coa={c} ctx={ctx} scenarioKey={scenarioKey} />)}
          {result.launchFactors.length > 0 && (
            <div className="text-[11px]">
              <span className="text-primary font-mono text-[10px] uppercase">Other launch-day factors</span>
              <ul className="list-disc pl-4 text-muted-foreground">{result.launchFactors.map((f) => <li key={f}>{f}</li>)}</ul>
            </div>
          )}
          <details className="text-[11px] text-muted-foreground">
            <summary className="cursor-pointer text-accent">Assumptions</summary>
            <ul className="list-disc pl-4 mt-1 space-y-0.5">{result.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
          </details>
        </div>
      )}
    </section>
  );
}
