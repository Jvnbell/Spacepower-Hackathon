import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Globe from './components/Globe'
import Timeline, { type TPoint } from './components/Timeline'
import MissionBoard from './components/MissionBoard'
import Conditions from './components/Conditions'
import {
  api, fmtTime, LEVELS, SEV_COLORS, sevColor,
  type Assessment, type CatalogAsset, type Decision, type EventMeta, type Live, type Mission, type Timeline as TL, type WhatIfInput,
} from './api'

type Mode = 'live' | 'replay' | 'whatif'

const FLARES: [string, number | null][] = [['Live', null], ['None (B)', 1e-7], ['M1', 1e-5], ['M5', 5e-5], ['X1', 1e-4], ['X10', 1e-3]]
const PROTONS: [string, number | null][] = [['Live', null], ['Background', 0.3], ['S1 (10 pfu)', 10], ['S2 (100)', 100], ['S3 (1,000)', 1e3], ['S4 (10,000)', 1e4]]
const ELECTRONS: [string, number | null][] = [['Live', null], ['Quiet', 100], ['Alert (5,000)', 5e3], ['Extreme (50,000)', 5e4]]

function Picker({ label, options, value, onChange }: { label: string; options: [string, number | null][]; value: number | null; onChange: (v: number | null) => void }) {
  return (
    <>
      <span>{label}</span>
      <select value={String(value)} onChange={(e) => onChange(e.target.value === 'null' ? null : Number(e.target.value))}>
        {options.map(([l, v]) => <option key={l} value={String(v)}>{l}</option>)}
      </select>
      <span />
    </>
  )
}

export default function App() {
  const [mode, setMode] = useState<Mode>('replay')
  const [catalog, setCatalog] = useState<CatalogAsset[]>([])
  const [live, setLive] = useState<Live | null>(null)
  const [events, setEvents] = useState<EventMeta[]>([])
  const [eventId, setEventId] = useState('starlink-2022')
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
    api.replayStep(tl.id, index).then((a) => { stepCache.current.set(key, a); setStep(a) }).catch(() => {})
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

  const current: Assessment | null = mode === 'live' ? live : mode === 'replay' ? step : wiResult
  const context = mode === 'live' ? 'live' : mode === 'replay' ? `replay:${eventId}:${index}` : `whatif:${JSON.stringify(wi)}`
  const ctxDecisions = decisions[context] || {}

  const decide = useCallback(async (m: Mission, d: 'approve' | 'reject') => {
    const entry: Decision = { mission_id: m.id, decision: d, operator, level: m.level, action: m.action, context }
    try {
      const saved = await api.decide(entry)
      setDecisions((prev) => ({ ...prev, [context]: { ...(prev[context] || {}), [m.id]: d } }))
      setLog((l) => [saved, ...l])
    } catch (e) { setError(String(e)) }
  }, [operator, context])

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
    const marks = tl.annotations.slice(0, 1).map((a) => ({ time: a.time, label: 'Launch', color: '#58a6ff' }))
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
        <h1>Space Weather Impact Translator<small>observations + forecasts → mission impact → action</small></h1>
        <div className="modes">
          {(['live', 'replay', 'whatif'] as Mode[]).map((m) => (
            <button key={m} className={mode === m ? 'active' : ''} onClick={() => setMode(m)}>
              {m === 'live' ? 'Live (NOAA)' : m === 'replay' ? 'Historical replay' : 'What-if'}
            </button>
          ))}
        </div>
        <div className="spacer" />
        <label className="operator">Operator <input value={operator} onChange={(e) => setOperator(e.target.value)} /></label>
        <span className="uncls">UNCLASSIFIED · OPEN DATA</span>
      </header>
      {current ? <Conditions a={current} /> : <div className="conditions muted">Loading conditions…</div>}
      {error && <div className="error">{error}</div>}
      <main>
        <section className="left">
          <div className="globe-wrap">
            <Globe catalog={catalog} states={current?.assets ?? []} deployment={deployment} selected={selected} onSelect={setSelected} />
            <div className="legend">{LEVELS.map((l, i) => <span key={l}><i style={{ background: SEV_COLORS[i] }} />{l}</span>)}</div>
          </div>
          <div className="bottom">
            {mode === 'replay' && (
              <>
                <div className="controls">
                  <select value={eventId} onChange={(e) => setEventId(e.target.value)}>
                    {events.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
                  </select>
                  <button onClick={() => setIndex((i) => Math.max(0, i - 1))}>◀</button>
                  <button onClick={() => setPlaying(!playing)}>{playing ? 'Pause' : 'Play'}</button>
                  <button onClick={() => setIndex((i) => Math.min((tl?.steps.length ?? 1) - 1, i + 1))}>▶</button>
                  {s && <span className="now">{fmtTime(s.time)} · Kp {s.kp.toFixed(1)}</span>}
                  {s && deployment && (
                    <span className="muted">{s.time < deployment.deploy_time ? `T-${((depTime - Date.parse(s.time)) / 3600e3).toFixed(1)} h to launch` : `T+${((Date.parse(s.time) - depTime) / 3600e3).toFixed(1)} h after launch`}</span>
                  )}
                </div>
                <Timeline points={replayPoints} index={index} onIndex={(i) => { setPlaying(false); setIndex(i) }} marks={replayMarks}
                  sevLabel={deployment ? 'Deployment-orbit drag risk' : 'Overall mission risk'} />
                {dep && (
                  <div className="context">
                    <div className="kpi"><div className="stat-l">Density vs quiet @ {dep.alt_km} km</div><div className="stat-v" style={{ color: sevColor(dep.severity) }}>{((dep.density_ratio - 1) * 100).toFixed(0)}%</div><div className="sub">NRLMSIS 2.1</div></div>
                    <div className="kpi"><div className="stat-l">Altitude loss</div><div className="stat-v">{(dep.decay_now_m_per_day / 1000).toFixed(1)} km/day</div><div className="sub">quiet: {(dep.decay_quiet_m_per_day / 1000).toFixed(1)} km/day</div></div>
                    <div className="kpi"><div className="stat-l">Unmodeled track error</div><div className="stat-v">{dep.track_error_24h_km.toFixed(0)} km</div><div className="sub">after 24 h · {dep.track_error_72h_km.toFixed(0)} km after 72 h</div></div>
                    <div className="kpi"><div className="stat-l">Drag risk</div><div className="stat-v" style={{ color: sevColor(dep.severity) }}>{LEVELS[dep.severity]}</div><div className="sub">{deployment?.name}</div></div>
                  </div>
                )}
                {tl?.first_high_drag_flag && tl.lead_hours_before_deploy != null && (
                  <div className="callout">
                    First HIGH drag-risk flag for the {deployment?.alt_km} km deployment orbit: <b>{fmtTime(tl.first_high_drag_flag)}</b>, <b>{tl.lead_hours_before_deploy.toFixed(1)} h before launch</b>, computed from archived GFZ Kp/ap and F10.7 only.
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
                  <div className="kpi"><div className="stat-l">Forecast peak Kp</div><div className="stat-v">{live.outlook.peak_kp?.toFixed(2) ?? 'n/a'}</div><div className="sub">{live.outlook.peak_time ? fmtTime(live.outlook.peak_time) : ''}</div></div>
                  <div className="kpi"><div className="stat-l">Lead time</div><div className="stat-v">{live.outlook.lead_hours != null ? `${live.outlook.lead_hours.toFixed(0)} h` : 'n/a'}</div><div className="sub">to forecast peak</div></div>
                  <div className="kpi"><div className="stat-l">Risk at forecast peak</div><div className="stat-v" style={{ color: sevColor(live.forecast_peak?.overall.severity ?? 0) }}>{live.forecast_peak?.overall.level ?? 'n/a'}</div><div className="sub">same rules, forecast inputs</div></div>
                  <div className="kpi"><div className="stat-l">Flare / proton odds (today)</div><div className="stat-v">{live.outlook.days[0]?.r1_r2_prob ?? '–'}% / {live.outlook.days[0]?.s1_plus_prob ?? '–'}%</div><div className="sub">R1–R2 / S1+</div></div>
                </div>
              </>
            )}
            {mode === 'whatif' && (
              <div className="whatif">
                <span>Kp</span>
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
          {current ? (
            <>
              <div className="overall">
                <span className="badge" style={{ background: sevColor(current.overall.severity) }}>{current.overall.level}</span>
                <b>Overall mission risk</b>
                <span className="muted">{mode === 'live' ? 'live NOAA SWPC' : mode === 'replay' ? 'replay' : 'what-if scenario'}</span>
              </div>
              <MissionBoard missions={current.missions} decisions={ctxDecisions} onDecide={decide}
                onFocus={(ids) => setSelected(ids.length ? ids[0] : null)} />
              <div className="panel">
                <h3>Operator brief <button onClick={genBrief} disabled={briefBusy}>{briefBusy ? 'Generating…' : 'Generate brief'}</button></h3>
                <div className="brief">{aiBrief?.text ?? current.brief}</div>
                <div className="gen">{aiBrief ? `Generator: ${aiBrief.generator}` : 'Generator: rules engine (deterministic)'}</div>
              </div>
              <div className="panel">
                <h3>Decision audit log</h3>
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
      </main>
    </div>
  )
}
