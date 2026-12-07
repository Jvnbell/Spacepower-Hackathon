import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import {
  useGetSpaceWeather,
  getGetSpaceWeatherQueryKey,
  useGetSatellites,
  getGetSatellitesQueryKey,
  useGetReplay,
  getGetReplayQueryKey,
  useGetLaunchBoard,
  getGetLaunchBoardQueryKey,
  useGetLaunchCoa,
  getGetLaunchCoaQueryKey,
  type GetLaunchCoaParams,
  type Exposure,
  type GetReplayParams,
  type Period,
  type Satellite,
  type WhatIf,
} from "@workspace/api-client-react";
import { ConditionsHeader } from "@/components/conditions-header";
import { GlobePanel } from "@/components/globe-panel";
import { Timeline } from "@/components/timeline";
import { ImpactPanel } from "@/components/impact-panel";
import { AlertsFeed } from "@/components/alerts-feed";
import { SourcesFooter } from "@/components/sources-footer";
import { ModeBar } from "@/components/mode-bar";
import { ReplayControls } from "@/components/replay-controls";
import { WhatIfControls } from "@/components/whatif-controls";
import { FleetPanel } from "@/components/fleet-panel";
import { DecisionLog } from "@/components/decisions";
import { BriefDialog } from "@/components/brief-dialog";
import { SatDetail } from "@/components/sat-detail";
import { LaunchBoardPanel, RecentObjectsPanel } from "@/components/launch-board";
import { CoaPanel, type CoaInputs } from "@/components/coa-panel";
import type { LaunchMarker } from "@/components/timeline";
import type { GlobeSat } from "@/components/globe/earth-globe";
import { buildBrief, type Mode } from "@/lib/brief";
import { buildRecs, fleetRows, geoAt, geoVec, orbitTrack, type Geo } from "@/lib/sats";
import { fmtUtc, impactSev, nearestPeriodIndex, SEV_HEX, subsolar } from "@/lib/sw";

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

const DAY = 86400000;
const OP_KEY = "swmi.operator";

export default function Dashboard() {
  const q = useGetSpaceWeather({ query: { queryKey: getGetSpaceWeatherQueryKey(), refetchInterval: 180000, refetchOnWindowFocus: false } });
  const satQ = useGetSatellites({ query: { queryKey: getGetSatellitesQueryKey(), staleTime: 3600000, refetchOnWindowFocus: false } });
  const data = q.data;

  const [mode, setMode] = useState<Mode>("live");
  const [replayParams, setReplayParams] = useState<GetReplayParams | null>(null);
  const replayQ = useGetReplay(replayParams ?? undefined, {
    query: { enabled: mode === "replay" && !!replayParams, queryKey: getGetReplayQueryKey(replayParams ?? undefined), staleTime: Infinity, retry: false },
  });
  const replay = mode === "replay" && replayParams ? replayQ.data : undefined;
  const [whatIf, setWhatIf] = useState<WhatIf | null>(null);

  // Launch planning (live forecast only)
  const boardQ = useGetLaunchBoard({ query: { queryKey: getGetLaunchBoardQueryKey(), refetchInterval: 180000, refetchOnWindowFocus: false } });
  const board = boardQ.data;
  const [launchSel, setLaunchSel] = useState<string | null>(null);
  const [coaOverride, setCoaOverride] = useState<CoaInputs | null>(null);
  const launchId = launchSel ?? board?.launches.find((l) => l.assessment === "assessed" && l.dragRelevant)?.id ?? board?.launches[0]?.id ?? null;
  const coaParams: GetLaunchCoaParams | undefined = launchId ? { id: launchId, ...(coaOverride ?? {}) } : undefined;
  const coaQ = useGetLaunchCoa(coaParams ?? { id: "" }, {
    query: { enabled: mode === "live" && !!launchId, queryKey: getGetLaunchCoaQueryKey(coaParams), refetchInterval: 180000, refetchOnWindowFocus: false, retry: false, placeholderData: (prev) => (prev && prev.launch.id === launchId ? prev : undefined) },
  });
  const coa = coaQ.data && coaQ.data.launch.id === launchId ? coaQ.data : undefined;
  // Re-assess the selected launch whenever a new forecast snapshot arrives, so live COAs never lag the forecast.
  const snapshotAt = q.data?.generatedAt;
  const refetchCoa = coaQ.refetch;
  const refetchBoard = boardQ.refetch;
  const coaEnabled = mode === "live" && !!launchId;
  useEffect(() => {
    if (!snapshotAt) return;
    void refetchBoard();
    if (coaEnabled) void refetchCoa();
  }, [snapshotAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const refreshAll = () => {
    void q.refetch();
    void boardQ.refetch();
    if (coaEnabled) void refetchCoa();
  };

  const [operator, setOperatorState] = useState(() => {
    try {
      return localStorage.getItem(OP_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const setOperator = (s: string) => {
    setOperatorState(s);
    try {
      localStorage.setItem(OP_KEY, s);
    } catch {
      /* storage blocked */
    }
  };

  const [briefOpen, setBriefOpen] = useState(false);
  const [selSat, setSelSat] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);

  // Active scenario
  const scen = useMemo(() => {
    if (mode === "replay") {
      return {
        periods: replay?.periods ?? ([] as Period[]),
        exposure: replay?.exposure ?? ([] as Exposure[]),
        extra: replay?.satellites ?? ([] as Satellite[]),
        name: replay ? `Replay: ${replay.name}` : "Replay (none loaded)",
      };
    }
    if (mode === "whatif") {
      return { periods: whatIf ? [whatIf.period] : [], exposure: whatIf?.exposure ?? [], extra: [] as Satellite[], name: whatIf ? `What-if Kp ${whatIf.period.kp ?? "?"} F10.7 ${whatIf.period.radioFlux ?? "?"} R${whatIf.period.r ?? "?"} S${whatIf.period.s ?? "?"}` : "What-if" };
    }
    return { periods: data?.periods ?? [], exposure: data?.exposure ?? [], extra: [] as Satellite[], name: "Live NOAA forecast" };
  }, [mode, replay, whatIf, data]);

  const periods = scen.periods;
  const nowIndex = useMemo(() => (mode === "live" ? nearestPeriodIndex(periods, now) : -1), [mode, periods, now]);
  const markerIdx = replay?.marker ? nearestPeriodIndex(periods, Date.parse(replay.marker.time)) : null;
  const flagIdx = replay?.flag ? nearestPeriodIndex(periods, Date.parse(replay.flag.time)) : null;
  const launchMarkers = useMemo<LaunchMarker[]>(() => {
    if (mode !== "live" || !periods.length || !board) return [];
    const t0 = Date.parse(periods[0].time);
    const t1 = Date.parse(periods[periods.length - 1].endTime);
    return board.launches.flatMap((l) => {
      const t = Date.parse(l.windowStart ?? l.net);
      if (!(t >= t0 && t < t1)) return [];
      return [{ index: nearestPeriodIndex(periods, t), label: `${l.name} · ${fmtUtc(l.windowStart ?? l.net)} · ${l.level}`, sev: l.assessment === "assessed" ? l.severity : "unknown", selected: l.id === launchId }];
    });
  }, [mode, periods, board, launchId]);

  const [index, setIndex] = useState(0);
  const scenKey = `${mode}:${replay?.id ?? ""}:${replay?.start ?? ""}:${periods.length > 0}`;
  const defaults = useRef({ nowIndex, markerIdx });
  defaults.current = { nowIndex, markerIdx };
  useEffect(() => {
    if (mode === "live") setIndex(Math.max(0, defaults.current.nowIndex));
    else if (mode === "replay") setIndex(defaults.current.markerIdx ?? 0);
    else setIndex(0);
  }, [scenKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const selIdx = periods.length ? Math.min(index, periods.length - 1) : 0;
  const sel = periods[selIdx] ?? null;

  // Satellites
  const allSats = useMemo(() => [...(satQ.data?.satellites ?? []), ...scen.extra], [satQ.data, scen.extra]);
  const recs = useMemo(() => buildRecs(allSats), [allSats]);
  const satMs = useMemo(() => {
    if (mode === "live" && sel && selIdx !== nowIndex) {
      const mid = (Date.parse(sel.time) + Date.parse(sel.endTime)) / 2;
      if (Math.abs(mid - now) < 2 * DAY) return mid;
    }
    return now;
  }, [mode, sel, selIdx, nowIndex, now]);
  const satLive = satMs === now;
  const geos = useMemo(() => {
    const m = new Map<string, Geo>();
    const d = new Date(satMs);
    recs.forEach((rec, id) => {
      const g = geoAt(rec, d);
      if (g) m.set(id, g);
    });
    return m;
  }, [recs, satMs]);
  const rows = useMemo(() => fleetRows(allSats, scen.exposure, selIdx), [allSats, scen.exposure, selIdx]);
  const rowById = useMemo(() => new Map(rows.map((r) => [r.sat.id, r])), [rows]);
  const globeSats = useMemo<GlobeSat[]>(
    () =>
      allSats.flatMap((s) => {
        const g = geos.get(s.id);
        if (!g) return [];
        const sev = rowById.get(s.id)?.sev ?? "unknown";
        return [{ id: s.id, color: SEV_HEX[sev], synthetic: s.synthetic, selected: s.id === selSat, pos: geoVec(g) }];
      }),
    [allSats, geos, rowById, selSat],
  );
  const selRow = selSat ? rowById.get(selSat) ?? null : null;
  const trackMinute = Math.floor(satMs / 60000);
  const track = useMemo(() => {
    if (!selRow) return null;
    const rec = recs.get(selRow.sat.id);
    return rec ? orbitTrack(rec, selRow.sat, new Date(trackMinute * 60000)) : null;
  }, [selRow, recs, trackMinute]);

  const view = useMemo(() => {
    const imp = sel?.impacts ?? [];
    const sunTime = mode === "live" && sel ? new Date((Date.parse(sel.time) + Date.parse(sel.endTime)) / 2) : mode === "replay" && sel ? new Date(Date.parse(sel.time)) : new Date(satMs);
    const curKp = data?.current.kp ?? null;
    const schematic = sel?.kp != null && (mode !== "live" || (curKp != null && sel.kp > curKp && selIdx !== nowIndex));
    return {
      sun: subsolar(sunTime),
      rSeverity: sel?.r ? Math.min(1, 0.35 + sel.r * 0.15) : 0,
      sSeverity: sel?.s ? Math.min(1, 0.35 + sel.s * 0.15) : 0,
      schematicBoundaryLat: schematic ? Math.max(40, 66.5 - 2.6 * (sel!.kp as number)) : null,
      schematic,
      gpsSev: impactSev(imp, "pnt"),
      dragSev: impactSev(imp, "drag"),
      orbitSev: { leo: impactSev(imp, "drag"), meo: impactSev(imp, "pnt"), geo: impactSev(imp, "charging") },
    };
  }, [sel, selIdx, nowIndex, data, mode, satMs]);

  const brief = useMemo(
    () =>
      briefOpen
        ? buildBrief({
            mode,
            scenario: scen.name,
            period: sel,
            current: data?.current ?? null,
            tec: data?.tec ?? null,
            fleet: rows,
            operator,
            finding: replay?.finding ?? null,
            limitations: replay?.limitations ?? null,
            coa: mode === "replay" && replay?.coa ? { result: replay.coa, label: "HINDSIGHT (archived observations as a perfect forecast)" } : mode === "live" && coa ? { result: coa, label: "LIVE FORECAST" } : null,
          })
        : "",
    [briefOpen, mode, scen.name, sel, data, rows, operator, replay, coa],
  );

  if (q.isLoading) {
    return (
      <div className="min-h-[100dvh]">
        <ConditionsHeader current={null} generatedAt={null} fetching onRefresh={refreshAll} />
        <LoadingState />
      </div>
    );
  }

  if (q.isError || !data) {
    return (
      <div className="min-h-[100dvh]">
        <ConditionsHeader current={null} generatedAt={null} fetching={q.isFetching} onRefresh={refreshAll} />
        <div className="max-w-lg mx-auto mt-24 panel p-6 text-center" data-testid="state-error">
          <AlertTriangle className="h-8 w-8 text-destructive mx-auto" />
          <h2 className="font-display text-lg font-bold uppercase mt-3">Feed link lost</h2>
          <p className="text-sm text-muted-foreground mt-2">The space weather service did not respond. No values are shown rather than guessing. Retry, or consult NOAA SWPC directly.</p>
          <button onClick={refreshAll} className="mt-4 inline-flex items-center gap-2 h-9 px-4 rounded-md bg-primary text-primary-foreground font-display text-xs font-bold uppercase" data-testid="button-retry">
            <RefreshCw className={`h-3.5 w-3.5 ${q.isFetching ? "animate-spin" : ""}`} /> Retry
          </button>
        </div>
      </div>
    );
  }

  const degraded = [...data.sources, ...(satQ.data?.sources ?? [])].filter((s) => s.status !== "available");
  const emptyText =
    mode === "replay"
      ? replayParams
        ? replayQ.isLoading
          ? "Re-running mission rules against the archive..."
          : "No replay periods returned. Treat as unknown."
        : "Pick a storm above to replay it through the mission rules."
      : mode === "whatif"
        ? "Assessing operator-entered conditions..."
        : undefined;

  return (
    <div className="min-h-[100dvh]">
      <ConditionsHeader current={data.current} generatedAt={data.generatedAt} fetching={q.isFetching} onRefresh={refreshAll} tec={data.tec} />
      <main className="p-3 sm:p-4 lg:p-6 space-y-4 max-w-[1800px] mx-auto">
        <ModeBar
          mode={mode}
          onMode={(m) => {
            setMode(m);
          }}
          onBrief={() => setBriefOpen(true)}
        />
        {mode === "replay" && <ReplayControls params={replayParams} onLoad={setReplayParams} replay={replayQ.data} loading={replayQ.isFetching} error={replayQ.error} />}
        {mode === "whatif" && <WhatIfControls onResult={setWhatIf} />}
        {mode !== "live" && (
          <div className="text-[11px] font-mono text-muted-foreground px-1" data-testid="text-mode-note">
            Header readouts remain LIVE observations. Panels below show {mode === "replay" ? "the archived replay (hindsight)" : "the what-if scenario (not a forecast)"} applied to today's fleet.
          </div>
        )}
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
        <div className="grid lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] gap-4 lg:h-[calc(100dvh-150px)] lg:min-h-[640px]">
          <GlobePanel
            sun={view.sun}
            aurora={data.aurora.coordinates}
            auroraTime={data.aurora.time}
            auroraNote={mode === "live" ? null : "AURORA: live snapshot hidden, does not apply to this scenario"}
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
            sats={globeSats}
            track={track}
            trackColor={selRow ? SEV_HEX[selRow.sev] : "#e8eefc"}
            onSelectSat={setSelSat}
            tec={mode === "live" && data.tec ? data.tec.grid : null}
            tecMax={data.tec?.peakTecu ?? 1}
            tecTime={data.tec?.time ?? null}
            satTime={new Date(satMs).toISOString()}
            satLive={satLive}
            detail={selRow ? <SatDetail row={selRow} geo={geos.get(selRow.sat.id) ?? null} onClose={() => setSelSat(null)} /> : null}
          />
          <ImpactPanel period={sel} ctx={{ mode, scenario: scen.name, operator, setOperator }} emptyText={emptyText} />
        </div>
        {selRow && (
          <div className="sm:hidden">
            <SatDetail row={selRow} geo={geos.get(selRow.sat.id) ?? null} onClose={() => setSelSat(null)} />
          </div>
        )}
        {mode === "whatif" ? (
          <div className="panel p-3 text-[12px] text-muted-foreground" data-testid="text-whatif-note">
            What-if assesses a single steady-state period with the same rules and drag model used for live and replay. Satellite positions are now ({fmtUtc(new Date(satMs).toISOString())}). It is not a forecast and is not tied to any date.
          </div>
        ) : (
          (mode === "live" || periods.length > 0) && (
            <Timeline
              periods={periods}
              index={selIdx}
              onChange={setIndex}
              nowIndex={nowIndex}
              marker={replay?.marker && markerIdx != null ? { index: markerIdx, label: replay.marker.label } : null}
              flag={replay?.flag && flagIdx != null ? { index: flagIdx, label: `first flag${replay.flag.leadHours != null ? `, ${replay.flag.leadHours.toFixed(1)} h lead` : ""}` } : null}
              launches={launchMarkers}
            />
          )
        )}
        {mode === "live" && (
          <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4 items-start" data-testid="section-launch">
            <LaunchBoardPanel
              board={board}
              loading={boardQ.isLoading}
              error={boardQ.isError}
              selectedId={launchId}
              onSelect={(id) => {
                setLaunchSel(id);
                setCoaOverride(null);
              }}
            />
            <CoaPanel
              result={coa}
              title={coa ? `${coa.launch.name}${coa.launch.location ? ` · ${coa.launch.location}` : ""}` : board?.launches.find((l) => l.id === launchId)?.name ?? "No launch selected"}
              ctx={coa ? { mode: "launch", scenario: `Launch: ${coa.launch.name}`, periodTime: coa.start, operator, setOperator } : null}
              scenarioKey={launchId ?? "none"}
              inputs={coa && coa.status !== "not_applicable" ? { altKm: coa.altKm, ballistic: coa.ballistic, exposureH: coa.exposureH } : null}
              onInputs={setCoaOverride}
              loading={coaQ.isFetching}
              error={coaQ.isError}
            />
          </div>
        )}
        {mode === "replay" && replay?.coa && (
          <CoaPanel
            result={replay.coa}
            title={`${replay.coa.name}: what the options were, in hindsight`}
            ctx={{ mode: "replay", scenario: scen.name, periodTime: replay.coa.start, operator, setOperator }}
            scenarioKey={replay.id}
            hindsight
          />
        )}
        <div className="grid lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] gap-4 items-start">
          <FleetPanel rows={rows} selectedId={selSat} onSelect={setSelSat} period={sel} loading={satQ.isLoading} error={satQ.isError} />
          <DecisionLog />
        </div>
        {mode === "live" && <RecentObjectsPanel board={board} loading={boardQ.isLoading} error={boardQ.isError} />}
        <AlertsFeed alerts={data.alerts} />
        <SourcesFooter sources={data.sources} disclaimer={data.disclaimer} scalesUrl={data.scalesUrl} generatedAt={data.generatedAt} cacheSeconds={data.cacheSeconds} />
      </main>
      <BriefDialog open={briefOpen} onOpenChange={setBriefOpen} text={brief} />
    </div>
  );
}
