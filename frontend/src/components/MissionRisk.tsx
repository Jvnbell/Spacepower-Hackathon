import { useEffect, useMemo, useState } from 'react'
import MissionGlobe from './MissionGlobe'
import ColaWindow from './ColaWindow'
import ConstellationRisk from './ConstellationRisk'
import { fmtTime, type Approach, type MissionBoardData, type MissionRisk as M, type RiskPart, type TleRefresh } from '../api'
import { levelTip } from '../tips'

export const RISK_COLORS: Record<string, string> = { NONE: '#2ea043', LOW: '#d4c62b', MEDIUM: '#f0883e', HIGH: '#f85149', 'NOT ASSESSED': '#6e7681' }
const ORDER = ['HIGH', 'MEDIUM', 'LOW', 'NOT ASSESSED', 'NONE']
const LEVELS = ['NONE', 'LOW', 'MEDIUM', 'HIGH']
const HOUR = 3600_000
const DEFAULT_WINDOW_H = 12

const when = (iso: string) => `${new Date(iso).toISOString().slice(8, 10)} ${new Date(iso).toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })} ${iso.slice(11, 16)}Z`

function objectsIn(p: RiskPart, a: number, b: number): RiskPart {
  const ap = (p.approaches ?? []).filter((x) => { const t = Date.parse(x.tca); return t >= a && t <= b })
  const level = ap.reduce((l, x) => Math.max(l, LEVELS.indexOf(x.level ?? 'LOW')), 0)
  const c = ap.reduce<Approach | null>((m, x) => (!m || x.range_km < m.range_km ? x : m), null)
  const summary = !c ? 'No object is predicted to pass within 5 km in this time window.'
    : `${c.other} is predicted to pass ${c.range_km.toFixed(1)} km away on ${when(c.tca)} at ${c.speed_km_s.toFixed(0)} km/s` +
      (c.max_prob ? `, worst-case collision chance about 1 in ${Math.round(1 / c.max_prob).toLocaleString()}` : '') + '.' +
      (ap.length > 1 ? ` ${ap.length - 1} other approach(es) within 5 km in this window.` : '')
  return { ...p, level, label: LEVELS[level], summary, approaches: ap, count: ap.length }
}

// Same rules as backend missions.combine, applied to the windowed object check.
function windowed(m: M, a: number, b: number): M {
  if (m.kind !== 'satellite' || m.objects.level == null) return m
  const objects = objectsIn(m.objects, a, b)
  const w = m.weather
  const known = [objects.level, w.level].filter((x): x is number => x != null)
  const lvl = Math.max(...known)
  const label = LEVELS[lvl]
  let why = lvl === 0 ? 'Combined risk is NONE: neither check found a concern.'
    : `Combined risk is ${label} because that is the higher of the two checks, set by ${[objects.level === lvl && 'other objects', w.level === lvl && 'space weather'].filter(Boolean).join(' and ')}.`
  if (w.level == null) why += ' It covers only part of the picture: space weather could not be assessed.'
  if ((objects.level ?? 0) >= 1 && (w.level ?? 0) >= 2) why += ' Storm-time drag also makes the close-approach prediction less reliable, so re-check it.'
  const action = lvl === 0 ? 'No action needed.' : [
    (objects.level ?? 0) >= 2 ? 'Confirm the close approach with the owner/operator and official conjunction messages; prepare an avoidance maneuver decision.' : '',
    (w.level ?? 0) >= 2 ? 'Follow the mission-line actions under Details.' : '',
  ].filter(Boolean).join(' ') || 'Monitor; no action needed yet.'
  return { ...m, objects, level: lvl, label, why, action }
}

export function Badge({ label, big }: { label: string; big?: boolean }) {
  return <span data-tip={levelTip(label)} className={`risk-badge${big ? ' big' : ''}`} style={{ background: RISK_COLORS[label] }}>{label === 'NONE' ? 'NONE / NEGLIGIBLE' : label}</span>
}

function Part({ title, p }: { title: string; p: RiskPart }) {
  return (
    <div className="risk-part">
      <div className="risk-part-head"><b data-tip={title.startsWith('Other') ? 'Object COLA: close approaches with other catalogued satellites and debris (CelesTrak SOCRATES or SGP4 screening). Red on the globe.' : 'Space weather: drag, radiation, charging, comms and GNSS effects from NOAA observations and forecasts. Purple on the globe.'}>{title}</b><Badge label={p.label} /></div>
      <p>{p.summary}</p>
    </div>
  )
}

function tleEpoch(line1: string): string {
  const yy = Number(line1.slice(18, 20))
  return new Date(Date.UTC(yy < 57 ? 2000 + yy : 1900 + yy, 0, 1) + (Number(line1.slice(20, 32)) - 1) * 86400e3).toISOString()
}

function tleMessage(r: TleRefresh): string {
  if (r.offline) return 'Offline mode: using saved orbit data.'
  if (r.downloaded) return 'Downloaded a new CelesTrak catalog.'
  if (r.next_allowed_s) return `Reloaded. CelesTrak allows the next download in ${Math.ceil(r.next_allowed_s / 60)} min.`
  if (r.error) return 'CelesTrak not reachable; kept the newest orbit data on hand.'
  return 'Reloaded.'
}

export default function MissionRisk({ data, error, onOpenLaunch, onRefreshTle }: { data: MissionBoardData | null; error: string | null; onOpenLaunch: (id: string) => void; onRefreshTle: () => Promise<TleRefresh> }) {
  const [tleBusy, setTleBusy] = useState(false)
  const [tleMsg, setTleMsg] = useState('')
  const refreshTle = () => {
    setTleBusy(true)
    onRefreshTle().then((r) => setTleMsg(tleMessage(r))).catch((e) => setTleMsg(`Refresh failed: ${e}`)).finally(() => setTleBusy(false))
  }
  const [kind, setKind] = useState<'satellite' | 'launch' | 'constellation'>('satellite')
  const [sel, setSel] = useState<string | null>(null)
  const [details, setDetails] = useState(false)
  const [globe, setGlobe] = useState(true)
  const t0 = data ? Date.parse(data.generated_at) : 0
  const horizon = useMemo(() => {
    const ends = (data?.missions ?? []).map((x) => x.objects.window_end).filter((x): x is string => !!x).map(Date.parse)
    return ends.length ? Math.max(1, Math.min(168, Math.floor((Math.max(...ends) - t0) / HOUR))) : 0
  }, [data, t0])
  const [win, setWin] = useState<[number, number] | null>(null)
  const [ws, we] = win && win[1] <= horizon ? win : [0, Math.min(DEFAULT_WINDOW_H, horizon)]
  const range: [number, number] = [ws, we]
  const list = useMemo(() => (data?.missions ?? []).filter((m) => m.kind === kind)
    .map((m) => (ws === 0 && we === horizon ? m : windowed(m, t0 + ws * HOUR, t0 + we * HOUR)))
    .sort((a, b) => ORDER.indexOf(a.label) - ORDER.indexOf(b.label)), [data, kind, horizon, t0, ws, we])
  useEffect(() => { if (list.length && !list.some((m) => m.id === sel)) setSel(list[0].id) }, [list, sel])
  const m: M | undefined = list.find((x) => x.id === sel)

  const modes = (
    <div className="modes">
      <button className={kind === 'satellite' ? 'active' : ''} onClick={() => setKind('satellite')} data-tip="19 tracked public satellites (ISS, GPS, GOES, WGS and more)">Satellites on orbit</button>
      <button className={kind === 'constellation' ? 'active' : ''} onClick={() => setKind('constellation')} data-tip="Whole constellations (Starlink, Amazon Leo, OneWeb and more): close approaches between operators">Constellations on orbit</button>
      <button className={kind === 'launch' ? 'active' : ''} onClick={() => setKind('launch')} data-tip="Upcoming launches from Launch Library 2">Upcoming launches</button>
    </div>
  )
  if (kind === 'constellation') return <ConstellationRisk modes={modes} />
  if (!data) return <div className="loading">{error ?? 'Checking missions against other objects and space weather…'}</div>
  return (
    <div className="risk-view">
      <aside className="risk-list">
        {modes}
        {kind === 'satellite' && horizon > 0 && (
          <div className="cw-scope" data-tip="Collision ratings in this list use only the close approaches inside the COLA time window.">
            Collision ratings for <b>{fmtTime(new Date(t0 + range[0] * HOUR).toISOString())} → {fmtTime(new Date(t0 + range[1] * HOUR).toISOString())}</b>
          </div>
        )}
        {kind === 'satellite' && (
          <div className="tle-refresh">
            <button onClick={refreshTle} disabled={tleBusy} data-tip="Reload the orbit data (TLEs) used for the satellite tracks, positions and close-approach points. Downloads a new CelesTrak catalog if one is allowed now (CelesTrak allows one download per 2 h).">{tleBusy ? 'Refreshing…' : 'Refresh TLE'}</button>
            <span>
              {m?.track && 'line1' in m.track && <span data-tip="Time the orbit data (TLE) for the selected satellite was measured. Older TLEs give less accurate positions.">{m.name} TLE epoch {fmtTime(tleEpoch(m.track.line1))}</span>}
              {tleMsg && <small>{tleMsg}</small>}
            </span>
          </div>
        )}
        <div className="risk-rows">
          {list.map((x) => (
            <button key={x.id} className={`risk-row${x.id === sel ? ' active' : ''}`} onClick={() => setSel(x.id)} data-tip={`${x.name}\n${x.why}`}>
              <Badge label={x.label} />
              <span><b>{x.name}</b><small>{x.kind === 'launch' && x.net ? fmtTime(x.net) : x.subtitle}</small></span>
            </button>
          ))}
        </div>
      </aside>
      {m && (
        <section className="risk-main">
          {m.kind === 'satellite' && horizon > 0 && (
            <ColaWindow t0={t0} horizon={horizon} win={range} onChange={setWin}
              approaches={data.missions.find((x) => x.id === m.id)?.objects.approaches ?? []} />
          )}
          <div className="risk-banner" style={{ borderColor: RISK_COLORS[m.label] }}>
            <div className="risk-selected">Selected mission</div>
            <h2>{m.name}</h2>
            <div className="muted">{m.subtitle}</div>
            <div className="risk-headline">
              <div className="risk-level" data-tip="Combined risk is the higher of the object COLA and space weather checks."><small>Combined risk</small><Badge label={m.label} big /></div>
              <div className="risk-text">
                <p><b>Other objects:</b> {m.objects.summary}</p>
                <p><b>Space weather:</b> {m.weather.summary}</p>
                <p className="risk-why">{m.why}</p>
              </div>
            </div>
            <div className="risk-action"><b>What to do:</b> {m.action}</div>
          </div>
          <div className="risk-parts">
            <Part title="Other objects (collision avoidance)" p={m.objects} />
            <Part title="Space weather" p={m.weather} />
          </div>
          <div className="risk-toggles">
            <button className="risk-toggle" onClick={() => setDetails(!details)} data-tip="Methods, data sources, every close approach and the rating thresholds">{details ? 'Hide details' : 'Details: data, method and limits'}</button>
            <button className="risk-toggle" onClick={() => setGlobe(!globe)} data-tip="3D view: object COLAs in red, space weather in purple">{globe ? 'Hide globe' : 'Show globe'}</button>
          </div>
          {globe && <MissionGlobe m={{ ...m, objects: { ...m.objects, approaches: [...(m.objects.approaches ?? [])].sort((a, b) => a.range_km - b.range_km).slice(0, 25) } }} win={m.kind === 'satellite' && horizon ? [t0 + ws * HOUR, t0 + we * HOUR] : undefined} />}
          {details && (
            <div className="panel risk-details">
              <h3>Other objects</h3>
              <div><b>Method:</b> {m.objects.method ?? 'n/a'}</div>
              {m.objects.note && <div className="muted">{m.objects.note}</div>}
              {m.objects.approaches && m.objects.approaches.length > 0 && (
                <table className="recent">
                  <thead><tr><th>Object</th><th>Closest approach</th><th>Miss distance</th><th>Speed</th><th>Worst-case chance</th></tr></thead>
                  <tbody>{m.objects.approaches.slice(0, 8).map((a, i) => (
                    <tr key={i}><td>{a.other}</td><td>{fmtTime(a.tca)}</td><td>{a.range_km.toFixed(2)} km</td><td>{a.speed_km_s.toFixed(1)} km/s</td>
                      <td>{a.max_prob == null ? 'not computed' : a.max_prob > 0 ? `1 in ${Math.round(1 / a.max_prob).toLocaleString()}` : '0'}</td></tr>
                  ))}</tbody>
                </table>
              )}
              <h3 style={{ marginTop: 12 }}>Space weather</h3>
              <div><b>Method:</b> {m.weather.method ?? 'n/a'}</div>
              {m.weather.lines?.map((l) => <div key={l.id}><b>{l.mission}</b> ({l.level}): {l.impact} <span className="muted">Action: {l.action}</span></div>)}
              {m.weather.eval && <div>Peak Kp {m.weather.eval.kp_max.toFixed(1)} · density ×{m.weather.eval.density_ratio.toFixed(2)} vs quiet · drift {m.weather.eval.track_error_24h_km.toFixed(1)} km/day at {m.weather.eval.alt_km.toFixed(0)} km</div>}
              {m.kind === 'launch' && <button className="risk-open" onClick={() => onOpenLaunch(m.id.slice(7))}>Open launch COAs for this mission</button>}
              <h3 style={{ marginTop: 12 }}>How the levels are set</h3>
              <ul>{data.thresholds.map((t) => <li key={t}>{t}</li>)}</ul>
              <div className="muted">Screening aid built on public data. It does not replace official conjunction messages or the launch provider's collision-avoidance screening. Assessed {fmtTime(data.generated_at)}.</div>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
