import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { useGetSpaceWeather, getGetSpaceWeatherQueryKey } from "@workspace/api-client-react";
import { ConditionsHeader } from "@/components/conditions-header";
import { GlobePanel } from "@/components/globe-panel";
import { Timeline } from "@/components/timeline";
import { ImpactPanel } from "@/components/impact-panel";
import { AlertsFeed } from "@/components/alerts-feed";
import { SourcesFooter } from "@/components/sources-footer";
import { impactSev, maxSev, nearestPeriodIndex, subsolar } from "@/lib/sw";

function LoadingState() {
  return (
    <div className="p-4 lg:p-6 grid lg:grid-cols-[1.4fr_1fr] gap-4" data-testid="state-loading">
      <div className="skel h-[520px]" />
      <div className="space-y-2">
        <div className="skel h-16" />
        {Array.from({ length: 6 }).map((_, i) => <div key={i} className="skel h-20" />)}
      </div>
      <div className="skel h-40 lg:col-span-2" />
    </div>
  );
}

export default function Dashboard() {
  const q = useGetSpaceWeather({ query: { queryKey: getGetSpaceWeatherQueryKey(), refetchInterval: 180000, refetchOnWindowFocus: false } });
  const data = q.data;
  const periods = useMemo(() => data?.periods ?? [], [data]);
  const nowIndex = useMemo(() => nearestPeriodIndex(periods), [periods]);
  const [index, setIndex] = useState<number | null>(null);
  const init = useRef(false);
  useEffect(() => {
    if (!init.current && periods.length) {
      init.current = true;
      setIndex(nowIndex);
    }
  }, [periods.length, nowIndex]);
  const sel = periods.length ? periods[Math.min(index ?? nowIndex, periods.length - 1)] : null;
  const selIdx = sel ? periods.indexOf(sel) : 0;

  const view = useMemo(() => {
    const imp = sel?.impacts ?? [];
    const sunTime = sel ? new Date((Date.parse(sel.time) + Date.parse(sel.endTime)) / 2) : new Date();
    const curKp = data?.current.kp ?? null;
    const schematic = sel?.kp != null && curKp != null && sel.kp > curKp && selIdx !== nowIndex;
    return {
      sun: subsolar(sunTime),
      rSeverity: sel?.r ? Math.min(1, 0.35 + sel.r * 0.15) : 0,
      sSeverity: sel?.s ? Math.min(1, 0.35 + sel.s * 0.15) : 0,
      schematicBoundaryLat: schematic ? Math.max(40, 66.5 - 2.6 * (sel!.kp as number)) : null,
      schematic,
      gpsSev: impactSev(imp, "pnt"),
      dragSev: impactSev(imp, "drag"),
      orbitSev: {
        leo: maxSev([impactSev(imp, "drag"), impactSev(imp, "radar")]),
        meo: impactSev(imp, "pnt"),
        geo: maxSev([impactSev(imp, "charging"), impactSev(imp, "satcom")]),
      },
    };
  }, [sel, selIdx, nowIndex, data]);

  if (q.isLoading) {
    return (
      <div className="min-h-[100dvh]">
        <ConditionsHeader current={null} generatedAt={null} fetching onRefresh={() => q.refetch()} />
        <LoadingState />
      </div>
    );
  }

  if (q.isError || !data) {
    return (
      <div className="min-h-[100dvh]">
        <ConditionsHeader current={null} generatedAt={null} fetching={q.isFetching} onRefresh={() => q.refetch()} />
        <div className="max-w-lg mx-auto mt-24 panel p-6 text-center" data-testid="state-error">
          <AlertTriangle className="h-8 w-8 text-destructive mx-auto" />
          <h2 className="font-display text-lg font-bold uppercase mt-3">Feed link lost</h2>
          <p className="text-sm text-muted-foreground mt-2">The space weather service did not respond. No values are shown rather than guessing. Retry, or consult NOAA SWPC directly.</p>
          <button onClick={() => q.refetch()} className="mt-4 inline-flex items-center gap-2 h-9 px-4 rounded-md bg-primary text-primary-foreground font-display text-xs font-bold uppercase" data-testid="button-retry">
            <RefreshCw className={`h-3.5 w-3.5 ${q.isFetching ? "animate-spin" : ""}`} /> Retry
          </button>
        </div>
      </div>
    );
  }

  const degraded = data.sources.filter((s) => s.status !== "available");

  return (
    <div className="min-h-[100dvh]">
      <ConditionsHeader current={data.current} generatedAt={data.generatedAt} fetching={q.isFetching} onRefresh={() => q.refetch()} />
      <main className="p-3 sm:p-4 lg:p-6 space-y-4 max-w-[1800px] mx-auto">
        {(degraded.length > 0 || q.isRefetchError) && (
          <div className="flex flex-wrap items-center gap-2 text-[12px] border border-[#f9d23c]/40 bg-[#f9d23c]/5 rounded-lg px-3 py-2" data-testid="banner-partial">
            <AlertTriangle className="h-4 w-4 text-[#f9d23c]" />
            <span>Partial data:</span>
            {degraded.map((s) => (
              <span key={s.id} className="font-mono text-muted-foreground">{s.name} ({s.status})</span>
            ))}
            {q.isRefetchError && <span className="font-mono text-destructive">last refresh failed, showing previous snapshot</span>}
            <span className="text-muted-foreground">Affected values show N/A or Unknown, never nominal.</span>
          </div>
        )}
        <div className="grid lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] gap-4 lg:h-[calc(100dvh-150px)] lg:min-h-[620px]">
          <GlobePanel
            sun={view.sun}
            aurora={data.aurora.coordinates}
            auroraTime={data.aurora.time}
            selectedTime={sel?.time ?? null}
            rSeverity={view.rSeverity}
            sSeverity={view.sSeverity}
            rLevel={sel?.r ?? null}
            sLevel={sel?.s ?? null}
            schematicBoundaryLat={view.schematicBoundaryLat}
            schematic={view.schematic}
            gpsSev={view.gpsSev}
            dragSev={view.dragSev}
            orbitSev={view.orbitSev}
          />
          <ImpactPanel period={sel} />
        </div>
        <Timeline periods={periods} index={selIdx} onChange={setIndex} nowIndex={nowIndex} />
        <AlertsFeed alerts={data.alerts} />
        <SourcesFooter sources={data.sources} disclaimer={data.disclaimer} scalesUrl={data.scalesUrl} generatedAt={data.generatedAt} cacheSeconds={data.cacheSeconds} />
      </main>
    </div>
  );
}
