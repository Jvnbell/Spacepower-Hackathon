import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ClipboardList, Loader2, X } from "lucide-react";
import { useCreateDecision, useListDecisions, getListDecisionsQueryKey, type Decision, type Impact } from "@workspace/api-client-react";
import type { Mode } from "@/lib/brief";
import { ago, fmtUtc, SEV_HEX, SEV_LABEL, type Sev } from "@/lib/sw";

export interface DecisionCtx {
  mode: Mode | "launch";
  scenario: string;
  periodTime: string;
  operator: string;
  setOperator: (s: string) => void;
}

export function useDecisions() {
  return useListDecisions({ query: { queryKey: getListDecisionsQueryKey(), refetchInterval: 60000 } });
}

export function DecisionControl({ impact, ctx }: { impact: Impact; ctx: DecisionCtx }) {
  const qc = useQueryClient();
  const list = useDecisions();
  const create = useCreateDecision();
  const [pending, setPending] = useState<"approve" | "reject" | null>(null);
  const [note, setNote] = useState("");
  const prior = list.data?.find((d) => d.scenario === ctx.scenario && d.periodTime === ctx.periodTime && d.impactId === impact.id);

  const submit = () => {
    if (!pending || !ctx.operator.trim()) return;
    create.mutate(
      {
        data: {
          mode: ctx.mode,
          scenario: ctx.scenario.slice(0, 200),
          periodTime: ctx.periodTime,
          impactId: impact.id,
          impactName: impact.name,
          severity: impact.severity,
          recommendation: impact.action.slice(0, 2000),
          decision: pending,
          operator: ctx.operator.trim().slice(0, 80),
          note: note.trim() ? note.trim().slice(0, 500) : undefined,
        },
      },
      {
        onSuccess: () => {
          setPending(null);
          setNote("");
          qc.invalidateQueries({ queryKey: getListDecisionsQueryKey() });
        },
      },
    );
  };

  return (
    <div className="mt-2 pt-2 border-t border-border/60">
      <div className="flex flex-wrap items-center gap-1.5">
        {prior && (
          <span className={`text-[10px] font-mono uppercase px-1.5 py-0.5 rounded border ${prior.decision === "approve" ? "border-[#2fbf7a]/50 text-[#2fbf7a]" : "border-[#ec3b4b]/50 text-[#ec3b4b]"}`} data-testid={`status-decision-${impact.id}`}>
            {prior.decision === "approve" ? "Approved" : "Rejected"} by {prior.operator} · {ago(prior.createdAt)}
          </span>
        )}
        <div className="ml-auto flex gap-1.5">
          {(["approve", "reject"] as const).map((d) => (
            <button
              key={d}
              onClick={() => setPending((p) => (p === d ? null : d))}
              data-testid={`button-${d}-${impact.id}`}
              className={`h-6 px-2 flex items-center gap-1 rounded border text-[10px] font-mono uppercase transition-colors ${
                pending === d ? (d === "approve" ? "bg-[#2fbf7a]/20 border-[#2fbf7a] text-[#2fbf7a]" : "bg-[#ec3b4b]/20 border-[#ec3b4b] text-[#ec3b4b]") : "border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              {d === "approve" ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />} {d}
            </button>
          ))}
        </div>
      </div>
      {pending && (
        <div className="rise mt-2 grid gap-1.5 sm:grid-cols-[140px_1fr_auto] items-start">
          <input value={ctx.operator} onChange={(e) => ctx.setOperator(e.target.value)} placeholder="Operator callsign" maxLength={80} className="h-7 rounded border border-border bg-background px-2 text-xs font-mono" data-testid={`input-operator-${impact.id}`} />
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" maxLength={500} className="h-7 rounded border border-border bg-background px-2 text-xs" data-testid={`input-note-${impact.id}`} />
          <button onClick={submit} disabled={!ctx.operator.trim() || create.isPending} className="h-7 px-3 rounded bg-primary text-primary-foreground text-[10px] font-display font-bold uppercase disabled:opacity-40 flex items-center gap-1" data-testid={`button-record-${impact.id}`}>
            {create.isPending && <Loader2 className="h-3 w-3 animate-spin" />} Record {pending}
          </button>
          <p className="sm:col-span-3 text-[10px] text-muted-foreground">Logged to the audit trail only. Nothing is sent to any spacecraft or system.{create.isError ? " Record failed, try again." : ""}</p>
        </div>
      )}
    </div>
  );
}

function Row({ d }: { d: Decision }) {
  const sev = (d.severity in SEV_HEX ? d.severity : "unknown") as Sev;
  const ok = d.decision === "approve";
  return (
    <li className="grid grid-cols-[auto_1fr] gap-x-2.5 py-2 border-b border-border/50 last:border-0" data-testid={`row-decision-${d.id}`}>
      <span className={`mt-0.5 h-5 w-5 grid place-items-center rounded ${ok ? "bg-[#2fbf7a]/15 text-[#2fbf7a]" : "bg-[#ec3b4b]/15 text-[#ec3b4b]"}`}>{ok ? <Check className="h-3 w-3" aria-hidden /> : <X className="h-3 w-3" aria-hidden />}</span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 text-xs">
          <span className={`font-mono text-[10px] font-semibold tracking-wider ${ok ? "text-[#2fbf7a]" : "text-[#ec3b4b]"}`} data-testid={`text-decision-${d.id}`}>{ok ? "APPROVED" : "REJECTED"}</span>
          <b className="font-display uppercase">{d.impactName}</b>
          <span className="font-mono text-[10px]" style={{ color: SEV_HEX[sev] }}>{SEV_LABEL[sev]}</span>
          <span className="font-mono text-[10px] text-muted-foreground uppercase">{d.mode}</span>
        </div>
        <div className="text-[11px] text-muted-foreground truncate">{d.scenario} · period {fmtUtc(d.periodTime)}</div>
        {d.note && <div className="text-[11px] italic">"{d.note}"</div>}
        <div className="font-mono text-[10px] text-muted-foreground">{d.operator} · {fmtUtc(d.createdAt)}</div>
      </div>
    </li>
  );
}

export function DecisionLog() {
  const q = useDecisions();
  return (
    <section className="panel p-3 sm:p-4 flex flex-col min-h-0" data-testid="panel-decisions">
      <div className="flex items-center gap-2 mb-1">
        <ClipboardList className="h-4 w-4 text-primary" />
        <h2 className="font-display text-sm font-bold uppercase tracking-wide">Decision log</h2>
        <span className="ml-auto text-[10px] font-mono text-muted-foreground">append-only</span>
      </div>
      <p className="text-[11px] text-muted-foreground mb-2">Operator approvals and rejections are recorded, not executed.</p>
      <div className="overflow-y-auto max-h-[420px] pr-1">
        {q.isLoading && Array.from({ length: 4 }).map((_, i) => <div key={i} className="skel h-12 mb-2" />)}
        {q.isError && <button onClick={() => q.refetch()} className="text-xs text-destructive underline" data-testid="button-retry-decisions">Log unavailable. Retry</button>}
        {q.data && q.data.length === 0 && (
          <div className="rounded border border-dashed border-border p-4 text-center text-xs text-muted-foreground">No decisions yet this watch. Approve or reject a mission line in the impacts panel to start the record.</div>
        )}
        <ul>{q.data?.slice(0, 25).map((d) => <Row key={d.id} d={d} />)}</ul>
      </div>
    </section>
  );
}
