import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Globe from './components/Globe'
import Timeline, { type TPoint } from './components/Timeline'
import MissionBoard from './components/MissionBoard'
import Conditions from './components/Conditions'
import MissionRisk from './components/MissionRisk'
import CoaBoard from './components/CoaBoard'
import { LaunchBoard, RecentObjects, STARLINK_ID } from './components/LaunchBoard'
import { Alerts, SourceHealth } from './components/Sources'
import {
  api, coaApi, missionApi, type MissionBoardData, fmtTime, LEVELS, SEV_COLORS, sevColor,
  type Alert, type Assessment, type CatalogAsset, type Coa, type CoaParams, type CoaResult, type LaunchRow, type RecentGroup, type SourceStatus, type Decision, type EventMeta, type Live, type Mission, type Timeline as TL, type WhatIfInput,
} from './api'
import { KPI_TIP, MODE_TIP, levelTip } from './tips'

type Mode = 'risk' | 'coa' | 'live' | 'replay' | 'whatif'

const FLARES: [string, number | null][] = [['Live', null], ['None (B)', 1e-7], ['M1', 1e-5], ['M5', 5e-5], ['X1', 1e-4], ['X10', 1e-3]]
const PROTONS: [string, number | null][] = [['Live', null], ['Background', 0.3], ['S1 (10 pfu)', 10], ['S2 (100)', 100], ['S3 (1,000)', 1e3], ['S4 (10,000)', 1e4]]
const ELECTRONS: [string, number | null][] = [['Live', null], ['Quiet', 100], ['Alert (5,000)', 5e3], ['Extreme (50,000)', 5e4]]

const PICK_TIP: Record<string, string> = {
  'Solar flare': 'Simulated GOES X-ray flare class. M1 = R1 radio blackout, X10 = R4.',
  'Proton event': 'Simulated ≥10 MeV proton flux. 10 pfu = S1 radiation storm.',
  Electrons: 'Simulated ≥2 MeV electron flux. Above 1,000 pfu raises internal charging risk.',
}

function Picker({ label, options, value, onChange }: { label: string; options: [string, number | null][]; value: number | null; onChange: (v: number | null) => void }) {
  return (
    <>
      <span data-tip={PICK_TIP[label]}>{label}</span>
      <select value={String(value)} onChange={(e) => onChange(e.target.value === 'null' ? null : Number(e.target.value))}>
        {options.map(([l, v]) => <option key={l} value={String(v)}>{l}</option>)}
      </select>
      <span />
    </>
  )
}

export default function App() {
  const [board, setBoard] = useState<MissionBoardData | null>(null)
  const [boardErr, setBoardErr] = useState<string | null>(null)
  const [mode, setMode] = useState<Mode>('risk')
  const [catalog, setCatalog] = useState<CatalogAsset[]>([])
  const [live, setLive] = useState<Live | null>(null)
  const [events, setEvents] = useState<EventMeta[]>([])
  const [eventId, setEventId] = useState('starlink-2022')
  const [histRange, setHistRange] = useState<{ start: string | null; end: string | null; max_days: number } | null>(null)
  const [histStart, setHistStart] = useState('2024-10-09')
  const [histDays, setHistDays] = useState(6)
  const [tl, setTl] = useState<TL | null>(null)
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [step, setStep] = useState<Assessment | null>(null)
  const [wi, setWi] = useState<WhatIfInput>({ kp: 7, xray_flux: 1e-4, proton_pfu: 100, electron_pfu: null })
  const [wiResult, setWiResult] = useState<Assessment | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [operator, setOperator] = useState(() => localStorage.getItem('operator') || 'SPC-1')
  const [decisions, setDecisions] = useState<Record<string, Record<string, 'approve' | 'reject'>>>({})
  const [log, setLog] = useState<Decision[]>([])
  const [aiBrief, setAiBrief] = useState<{ text: string; generator: string } | null>(null)
  const [briefBusy, setBriefBusy] = useState(false)
  const [error, setError] = useState('')
  const stepCache = useRef(new Map<string, Assessment>())
  const [launchRows, setLaunchRows] = useState<LaunchRow[]>([])
  const [launchSel, setLaunchSel] = useState(STARLINK_ID)
  const [coaParams, setCoaParams] = useState<CoaParams>({})
  const [coaRes, setCoaRes] = useState<CoaResult | null>(null)
  const [recent, setRecent] = useState<RecentGroup[]>([])
  const [srcs, setSrcs] = useState<{ noaa: SourceStatus[]; launch: SourceStatus[] }>({ noaa: [], launch: [] })
  const [alerts, setAlerts] = useState<Alert[]>([])

  useEffect(() => {
    const load = () => {
      missionApi.board().then((b) => { setBoard(b); setBoardErr('') }).catch((e) => setBoardErr(`Mission risk unavailable: ${e}`))
      coaApi.launches().then(setLaunchRows).catch((e) => setError(String(e)))
      coaApi.recent().then(setRecent).catch(() => {})
      coaApi.sources().then(setSrcs).catch(() => {})
      coaApi.alerts().then(setAlerts).catch(() => {})
    }
    load()
    coaApi.historyRange().then(setHistRange).catch(() => {})
    const t = setInterval(load, 1_800_000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    setCoaRes(null)
    const req = launchSel === STARLINK_ID ? coaApi.replayCoa('starlink-2022') : coaApi.launchCoa(launchSel, coaParams)
    req.then(setCoaRes).catch((e) => setError(String(e)))
  }, [launchSel, coaParams])

  useEffect(() => {
    api.assets().then(setCatalog).catch((e) => setError(String(e)))
    api.events().then(setEvents).catch(() => {})
    api.decisions().then(setLog).catch(() => {})
    const load = () => api.live().then(setLive).catch((e) => setError(String(e)))
    load()
    const t = setInterval(load, 300_000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => { localStorage.setItem('operator', operator) }, [operator])

  useEffect(() => {
    setTl(null); setStep(null); setPlaying(false)
    api.replay(eventId).then((t) => {
      setTl(t)
      const flag = t.first_high_drag_flag ? t.steps.findIndex((s) => s.time === t.first_high_drag_flag) : -1
      setIndex(flag > 0 ? Math.max(0, flag - 6) : 0)
    }).catch((e) => setError(String(e)))
  }, [eventId])

  useEffect(() => {
    if (!tl) return
    const key = `${tl.id}/${index}`
    const hit = stepCache.current.get(key)
    if (hit) { setStep(hit); return }
    let stale = false
    api.replayStep(tl.id, index).then((a) => { stepCache.current.set(key, a); if (!stale) setStep(a) }).catch(() => {})
    return () => { stale = true }
  }, [tl, index])

  useEffect(() => {
    if (!playing || !tl) return
    const t = setInterval(() => setIndex((i) => {
      if (i >= tl.steps.length - 1) { setPlaying(false); return i }
      return i + 1
    }), 900)
    return () => clearInterval(t)
  }, [playing, tl])

  useEffect(() => {
    if (mode !== 'whatif') return
    const t = setTimeout(() => api.whatif(wi).then(setWiResult).catch((e) => setError(String(e))), 250)
    return () => clearTimeout(t)
  }, [wi, mode])

  useEffect(() => { setAiBrief(null) }, [mode, index, eventId, wi])

  const current: Assessment | null = mode === 'live' || mode === 'coa' || mode === 'risk' ? live : mode === 'replay' ? step : wiResult
  const context = mode === 'coa' ? `coa:${launchSel}` : mode === 'live' ? 'live' : mode === 'replay' ? `replay:${eventId}:${index}` : `whatif:${JSON.stringify(wi)}`
  const ctxDecisions = decisions[context] || {}

  const refreshTle = useCallback(async () => {
    const r = await api.refreshTle()
    const [b, c] = await Promise.all([missionApi.board(), api.assets()])
    setBoard(b); setBoardErr(''); setCatalog(c)
    return r
  }, [])

  const decide = useCallback(async (m: Mission, d: 'approve' | 'reject') => {
    const entry: Decision = { mission_id: m.id, decision: d, operator, level: m.level, action: m.action, context }
    try {
      const saved = await api.decide(entry)
      setDecisions((prev) => ({ ...prev, [context]: { ...(prev[context] || {}), [m.id]: d } }))
      setLog((l) => [saved, ...l])
    } catch (e) { setError(String(e)) }
  }, [operator, context])

  const decideCoa = useCallback(async (c: Coa, d: 'approve' | 'reject') => {
    const entry: Decision = { mission_id: c.id, decision: d, operator, level: c.level, action: c.title, context }
    try {
      const saved = await api.decide(entry)
      setDecisions((prev) => ({ ...prev, [context]: { ...(prev[context] || {}), [c.id]: d } }))
      setLog((l) => [saved, ...l])
    } catch (e) { setError(String(e)) }
  }, [operator, context])

  const coaPoints: TPoint[] = useMemo(() => {
    if (!coaRes?.series || !coaRes.start) return []
    const t0 = Date.parse(coaRes.start), t1 = t0 + (coaRes.exposure_h ?? 72) * 3600e3
    return coaRes.series.map((p) => {
      const t = Date.parse(p.time)
      return { time: p.time, kp: p.kp, kind: p.kind, sev: t + 3 * 3600e3 > t0 && t < t1 ? coaRes.plan?.severity ?? 0 : 0 }
    })
  }, [coaRes])
  const coaMarks = useMemo(() => {
    if (!coaRes?.start) return []
    const end = new Date(Date.parse(coaRes.start) + (coaRes.exposure_h ?? 72) * 3600e3).toISOString()
    const marks = [{ time: coaRes.start, label: 'Launch / deploy', color: '#58a6ff' }, { time: end, label: 'Orbit raising', color: '#8b949e' }]
    const slip = coaRes.coas.find((c) => c.id === 'COA-2' && c.feasible && c.delay_h > 0)
    if (slip) marks.push({ time: new Date(Date.parse(coaRes.start) + slip.delay_h * 3600e3).toISOString(), label: `COA-2 slip`, color: '#2ea043' })
    return marks
  }, [coaRes])

  const genBrief = async () => {
    setBriefBusy(true)
    try {
      setAiBrief(await api.brief(mode === 'replay' ? { mode, event_id: eventId, index } : mode === 'whatif' ? { mode, whatif: wi } : { mode }))
    } finally { setBriefBusy(false) }
  }

  const replayPoints: TPoint[] = useMemo(() => (tl ? tl.steps.map((s) => ({ time: s.time, kp: s.kp, sev: tl.deployment_asset ? s.orbit_severity : s.overall })) : []), [tl])
  const livePoints: TPoint[] = useMemo(() => (live ? live.kp_series.map((p) => ({ time: p.time, kp: p.kp, sev: 0, kind: p.kind })) : []), [live])
  const replayMarks = useMemo(() => {
    if (!tl) return []
    const marks = tl.annotations.slice(0, 1).map((a) => ({ time: a.time, label: tl.deployment_asset ? 'Launch' : a.label, color: '#58a6ff' }))
    if (tl.first_high_drag_flag) marks.unshift({ time: tl.first_high_drag_flag, label: 'First HIGH drag flag', color: '#f85149' })
    return marks
  }, [tl])

  const s = mode === 'replay' && tl ? tl.steps[index] : null
  const dep = s?.deployment
  const deployment = mode === 'replay' ? tl?.deployment_asset ?? null : null
  const depTime = deployment ? Date.parse(deployment.deploy_time) : 0

  return (
    <div className="app">
      <header>
        <img className="logo" src="/swim-patch.svg" alt="SWIM: Space Weather (and Object) Impact Modeling" />
        <h1>Space Weather (and Object) Impact Modeling<small>observations + forecasts → mission impact → action</small></h1>
        <div className="modes">
          {(['risk', 'coa', 'live', 'replay', 'whatif'] as Mode[]).map((m) => (
            <button key={m} className={mode === m ? 'active' : ''} onClick={() => setMode(m)} data-tip={MODE_TIP[m]}>
              {m === 'risk' ? 'Mission risk' : m === 'coa' ? 'Launch COAs' : m === 'live' ? 'Live (NOAA)' : m === 'replay' ? 'Historical replay' : 'What-if'}
            </button>
          ))}
        </div>
        <div className="spacer" />
        <label className="operator" data-tip="Your call sign. It is saved with every Approve or Reject in the decision audit log.">Operator <input value={operator} onChange={(e) => setOperator(e.target.value)} /></label>
        <span className="uncls" data-tip="Built only on public, unclassified data: NOAA SWPC, CelesTrak, Launch Library 2 and GFZ Potsdam.">UNCLASSIFIED · OPEN DATA</span>
      </header>
      {current ? <Conditions a={current} /> : <div className="conditions muted">Loading conditions…</div>}
      {(mode === 'live' || mode === 'coa') && (live?.env.missing?.length || live?.env.assumed?.length) ? (
        <div className="partial">Partial data: {[...(live.env.missing ?? []).map((m) => `${m} unavailable`), ...(live.env.assumed ?? []).map((a) => `assumed ${a}`)].join(' · ')}. Affected values show n/a, never nominal.</div>
      ) : null}
      {error && <div className="error">{error}</div>}
      {mode === 'risk' ? <MissionRisk data={board} error={boardErr} onRefreshTle={refreshTle} onOpenLaunch={(id) => { setCoaParams({}); setLaunchSel(id); setMode('coa') }} /> : <main>
        <section className="left">
          {mode === 'coa' ? <LaunchBoard rows={launchRows} selected={launchSel} onSelect={(id) => { setCoaParams({}); setLaunchSel(id) }} /> : <div className="globe-wrap">
            <Globe catalog={catalog} states={current?.assets ?? []} deployment={deployment} selected={selected} onSelect={setSelected} />
            <div className="legend">{LEVELS.map((l, i) => <span key={l} data-tip={levelTip(l)}><i style={{ background: SEV_COLORS[i] }} />{l}</span>)}</div>
          </div>}
          <div className="bottom">
            {mode === 'coa' && coaRes && (
              <>
                <div className="controls">
                  <span className="now">Kp across launch + {coaRes.exposure_h ?? 72} h exposure window</span>
                  {coaRes.plan && <span className="muted">{coaRes.plan.confidence}</span>}
                </div>
                {coaPoints.length > 0 && <Timeline points={coaPoints} marks={coaMarks} sevLabel="Planned-orbit drag risk during exposure" />}
                {launchSel !== STARLINK_ID && coaRes.status !== 'not_applicable' && (
                  <div className="coa-params">
                    <span>What-if planning inputs:</span>
                    <label data-tip="Altitude where the spacecraft is released. Lower means more drag. Edit and click away to re-plan.">Insertion alt (km) <input type="number" min={150} max={2000} step={10} defaultValue={coaRes.alt_km} key={`a${launchSel}`}
                      onBlur={(e) => setCoaParams((p) => ({ ...p, alt_km: Number(e.target.value) }))} /></label>
                    <label data-tip="Hours the spacecraft stays at insertion altitude before orbit raising.">Exposure (h) <input type="number" min={3} max={240} step={3} defaultValue={coaRes.exposure_h} key={`e${launchSel}`}
                      onBlur={(e) => setCoaParams((p) => ({ ...p, exposure_h: Number(e.target.value) }))} /></label>
                    <label data-tip="Ballistic coefficient Cd·A/m. Higher means the spacecraft feels more drag for the same air density.">BC (m²/kg) <input type="number" min={0.001} max={0.2} step={0.001} defaultValue={coaRes.bc} key={`b${launchSel}`}
                      onBlur={(e) => setCoaParams((p) => ({ ...p, bc: Number(e.target.value) }))} /></label>
                  </div>
                )}
                {coaRes.plan && (
                  <div className="context">
                    <div className="kpi" data-tip={KPI_TIP['Planned drag risk']}><div className="stat-l">Planned drag risk</div><div className="stat-v" style={{ color: sevColor(coaRes.plan.severity) }}>{coaRes.plan.level}</div><div className="sub">{coaRes.plan.alt_km} km · Kp max {coaRes.plan.kp_max.toFixed(1)} (G{coaRes.plan.g})</div></div>
                    <div className="kpi" data-tip={KPI_TIP['Density vs quiet']}><div className="stat-l">Density vs quiet</div><div className="stat-v">{((coaRes.plan.density_ratio - 1) * 100).toFixed(0)}%</div><div className="sub">NRLMSIS 2.1, ap {coaRes.plan.ap_eff}</div></div>
                    <div className="kpi" data-tip={KPI_TIP['Altitude lost before raising']}><div className="stat-l">Altitude lost before raising</div><div className="stat-v">{coaRes.plan.altitude_loss_km.toFixed(1)} km</div><div className="sub">{coaRes.plan.decay_km_day.toFixed(1)} km/day (quiet {coaRes.plan.decay_quiet_km_day.toFixed(1)})</div></div>
                    <div className="kpi" data-tip={KPI_TIP['Unmodeled track error']}><div className="stat-l">Unmodeled track error</div><div className="stat-v">{coaRes.plan.track_error_24h_km.toFixed(0)} km</div><div className="sub">after 24 h</div></div>
                  </div>
                )}
              </>
            )}
            {mode === 'replay' && (
              <>
                <div className="controls">
                  <select value={eventId} onChange={(e) => setEventId(e.target.value)} data-tip="Curated storms and CelesTrak presets to replay">
                    {events.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
                    {!events.some((e) => e.id === eventId) && <option value={eventId}>Custom: {eventId.slice(3, 13)}</option>}
                  </select>
                  <button onClick={() => setIndex((i) => Math.max(0, i - 1))} data-tip="Previous 3-hour step">◀</button>
                  <button onClick={() => setPlaying(!playing)} data-tip="Play the storm forward step by step">{playing ? 'Pause' : 'Play'}</button>
                  <button onClick={() => setIndex((i) => Math.min((tl?.steps.length ?? 1) - 1, i + 1))} data-tip="Next 3-hour step">▶</button>
                  {s && <span className="now">{fmtTime(s.time)} · Kp {s.kp.toFixed(1)}</span>}
                  {s && deployment && (
                    <span className="muted">{s.time < deployment.deploy_time ? `T-${((depTime - Date.parse(s.time)) / 3600e3).toFixed(1)} h to launch` : `T+${((Date.parse(s.time) - depTime) / 3600e3).toFixed(1)} h after launch`}</span>
                  )}
                </div>
                {histRange?.start && (
                  <div className="coa-params">
                    <span>Replay any past storm:</span>
                    <label>Start (UTC) <input type="date" style={{ width: 130 }} min={histRange.start} max={histRange.end ?? undefined} value={histStart} onChange={(e) => setHistStart(e.target.value)} /></label>
                    <label>Days <input type="number" min={1} max={histRange.max_days} value={histDays} onChange={(e) => setHistDays(Number(e.target.value))} /></label>
                    <button className="why" onClick={() => { setError(''); setEventId(`sw-${histStart}-${Math.max(1, Math.min(histRange.max_days, histDays || 1))}`) }}>Load</button>
                    <span className="muted small">CelesTrak Kp/ap/F10.7 archive, {histRange.start.slice(0, 4)} to {histRange.end}</span>
                  </div>
                )}
                <Timeline points={replayPoints} index={index} onIndex={(i) => { setPlaying(false); setIndex(i) }} marks={replayMarks}
                  sevLabel={deployment ? 'Deployment-orbit drag risk' : 'Overall mission risk'} />
                {dep && (
                  <div className="context">
                    <div className="kpi" data-tip={KPI_TIP['Density vs quiet']}><div className="stat-l">Density vs quiet @ {dep.alt_km} km</div><div className="stat-v" style={{ color: sevColor(dep.severity) }}>{((dep.density_ratio - 1) * 100).toFixed(0)}%</div><div className="sub">NRLMSIS 2.1</div></div>
                    <div className="kpi" data-tip={KPI_TIP['Altitude loss']}><div className="stat-l">Altitude loss</div><div className="stat-v">{(dep.decay_now_m_per_day / 1000).toFixed(1)} km/day</div><div className="sub">quiet: {(dep.decay_quiet_m_per_day / 1000).toFixed(1)} km/day</div></div>
                    <div className="kpi" data-tip={KPI_TIP['Unmodeled track error']}><div className="stat-l">Unmodeled track error</div><div className="stat-v">{dep.track_error_24h_km.toFixed(0)} km</div><div className="sub">after 24 h · {dep.track_error_72h_km.toFixed(0)} km after 72 h</div></div>
                    <div className="kpi" data-tip={KPI_TIP['Drag risk']}><div className="stat-l">Drag risk</div><div className="stat-v" style={{ color: sevColor(dep.severity) }}>{LEVELS[dep.severity]}</div><div className="sub">{deployment?.name}</div></div>
                  </div>
                )}
                {tl?.first_high_drag_flag && tl.lead_hours_before_deploy != null && (
                  <div className="callout">
                    First HIGH drag-risk flag for the {deployment?.alt_km} km deployment orbit: <b>{fmtTime(tl.first_high_drag_flag)}</b>, <b>{tl.lead_hours_before_deploy.toFixed(1)} h before launch</b>, computed from archived Kp/ap and F10.7 only.
                  </div>
                )}
                {tl && !tl.deployment_asset && <div className="callout info">{tl.summary}</div>}
              </>
            )}
            {mode === 'live' && live && (
              <>
                <div className="controls"><span className="now">Observed / estimated / NOAA-predicted Kp</span><span className="muted">{live.outlook.source}</span></div>
                <Timeline points={livePoints} marks={[{ time: live.env.time, label: 'Now', color: '#58a6ff' }]} sevLabel="" />
                <div className="context">
                  <div className="kpi" data-tip={KPI_TIP['Forecast peak Kp']}><div className="stat-l">Forecast peak Kp</div><div className="stat-v">{live.outlook.peak_kp?.toFixed(2) ?? 'n/a'}</div><div className="sub">{live.outlook.peak_time ? fmtTime(live.outlook.peak_time) : ''}</div></div>
                  <div className="kpi" data-tip={KPI_TIP['Lead time']}><div className="stat-l">Lead time</div><div className="stat-v">{live.outlook.lead_hours != null ? `${live.outlook.lead_hours.toFixed(0)} h` : 'n/a'}</div><div className="sub">to forecast peak</div></div>
                  <div className="kpi" data-tip={KPI_TIP['Risk at forecast peak']}><div className="stat-l">Risk at forecast peak</div><div className="stat-v" style={{ color: sevColor(live.forecast_peak?.overall.severity ?? 0) }}>{live.forecast_peak?.overall.level ?? 'n/a'}</div><div className="sub">same rules, forecast inputs</div></div>
                  <div className="kpi" data-tip={KPI_TIP['Flare / proton odds (today)']}><div className="stat-l">Flare / proton odds (today)</div><div className="stat-v">{live.outlook.days[0]?.r1_r2_prob ?? '–'}% / {live.outlook.days[0]?.s1_plus_prob ?? '–'}%</div><div className="sub">R1–R2 / S1+</div></div>
                </div>
              </>
            )}
            {mode === 'whatif' && (
              <div className="whatif">
                <span data-tip="Planetary K index to simulate (0–9). Kp 5 = G1, Kp 9 = G5.">Kp</span>
                <input type="range" min={0} max={9} step={1 / 3} value={wi.kp} onChange={(e) => setWi({ ...wi, kp: Number(e.target.value) })} />
                <b>{wi.kp.toFixed(1)}</b>
                <Picker label="Solar flare" options={FLARES} value={wi.xray_flux} onChange={(v) => setWi({ ...wi, xray_flux: v })} />
                <Picker label="Proton event" options={PROTONS} value={wi.proton_pfu} onChange={(v) => setWi({ ...wi, proton_pfu: v })} />
                <Picker label="Electrons" options={ELECTRONS} value={wi.electron_pfu} onChange={(v) => setWi({ ...wi, electron_pfu: v })} />
              </div>
            )}
          </div>
        </section>
        <section className="right">
          {mode === 'coa' ? (
            <>
              {coaRes ? <CoaBoard r={coaRes} decisions={ctxDecisions} onDecide={decideCoa} /> : <div className="loading">Building courses of action…</div>}
              <RecentObjects groups={recent} />
              <div className="panel">
                <h3 data-tip="Every Approve or Reject, with operator, time and context, saved to a local append-only JSONL file.">Decision audit log</h3>
                <div className="audit">
                  {log.filter((d) => d.context.startsWith('coa:')).length === 0 && <span className="muted">No COA decisions recorded.</span>}
                  {log.filter((d) => d.context.startsWith('coa:')).slice(0, 15).map((d, i) => (
                    <div key={i}><span className="muted">{d.recorded_at ? fmtTime(d.recorded_at) : ''}</span> <b>{d.operator}</b> {d.decision}d <b>{d.mission_id}</b> {d.action} ({d.level}) <span className="muted">{d.context}</span></div>
                  ))}
                </div>
              </div>
              <SourceHealth noaa={srcs.noaa} launch={srcs.launch} />
            </>
          ) : current ? (
            <>
              <div className="overall">
                <span className="badge" data-tip={levelTip(current.overall.level) + '\nOverall risk is the worst of the mission lines below.'} style={{ background: sevColor(current.overall.severity) }}>{current.overall.level}</span>
                <b>Overall mission risk</b>
                <span className="muted">{mode === 'live' ? 'live NOAA SWPC' : mode === 'replay' ? 'replay' : 'what-if scenario'}</span>
              </div>
              <MissionBoard missions={current.missions} decisions={ctxDecisions} onDecide={decide}
                onFocus={(ids) => setSelected(ids.length ? ids[0] : null)} />
              <div className="panel">
                <h3>Operator brief <button onClick={genBrief} disabled={briefBusy} data-tip="Write a plain-language operator brief. Uses the configured LLM if one is set, otherwise the deterministic rules engine.">{briefBusy ? 'Generating…' : 'Generate brief'}</button></h3>
                <div className="brief">{aiBrief?.text ?? current.brief}</div>
                <div className="gen">{aiBrief ? `Generator: ${aiBrief.generator}` : 'Generator: rules engine (deterministic)'}</div>
              </div>
              {mode === 'live' && <Alerts alerts={alerts} />}
              {mode === 'live' && <SourceHealth noaa={srcs.noaa} launch={srcs.launch} />}
              <div className="panel">
                <h3 data-tip="Every Approve or Reject, with operator, time and context, saved to a local append-only JSONL file.">Decision audit log</h3>
                <div className="audit">
                  {log.length === 0 && <span className="muted">No decisions recorded.</span>}
                  {log.slice(0, 30).map((d, i) => (
                    <div key={i}><span className="muted">{d.recorded_at ? fmtTime(d.recorded_at) : ''}</span> <b>{d.operator}</b> {d.decision}d <b>{d.mission_id}</b> ({d.level}) <span className="muted">{d.context}</span></div>
                  ))}
                </div>
              </div>
            </>
          ) : <div className="loading">Loading assessment…</div>}
        </section>
      </main>}
    </div>
  )
}
