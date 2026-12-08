import { useEffect, useMemo, useState } from 'react'
import MissionGlobe from './MissionGlobe'
import { fmtTime, type MissionBoardData, type MissionRisk as M, type RiskPart } from '../api'
import { levelTip } from '../tips'

export const RISK_COLORS: Record<string, string> = { NONE: '#2ea043', LOW: '#d4c62b', MEDIUM: '#f0883e', HIGH: '#f85149', 'NOT ASSESSED': '#6e7681' }
const ORDER = ['HIGH', 'MEDIUM', 'LOW', 'NOT ASSESSED', 'NONE']

function Badge({ label, big }: { label: string; big?: boolean }) {
  return <span data-tip={levelTip(label)} className={`risk-badge${big ? ' big' : ''}`} style={{ background: RISK_COLORS[label] }}>{label === 'NONE' ? 'NONE / NEGLIGIBLE' : label}</span>
}

function Part({ title, p }: { title: string; p: RiskPart }) {
  return (
    <div className="risk-part">
      <div className="risk-part-head"><b data-tip={title.startsWith('Other') ? 'Object COLA: close approaches with other catalogued satellites and debris (CelesTrak SOCRATES or SGP4 screening). Magenta on the globe.' : 'Space weather: drag, radiation, charging, comms and GNSS effects from NOAA observations and forecasts. Purple on the globe.'}>{title}</b><Badge label={p.label} /></div>
      <p>{p.summary}</p>
    </div>
  )
}

export default function MissionRisk({ data, error, onOpenLaunch }: { data: MissionBoardData | null; error: string | null; onOpenLaunch: (id: string) => void }) {
  const [kind, setKind] = useState<'satellite' | 'launch'>('satellite')
  const [sel, setSel] = useState<string | null>(null)
  const [details, setDetails] = useState(false)
  const [globe, setGlobe] = useState(true)
  const list = useMemo(() => (data?.missions ?? []).filter((m) => m.kind === kind)
    .sort((a, b) => ORDER.indexOf(a.label) - ORDER.indexOf(b.label)), [data, kind])
  useEffect(() => { if (list.length && !list.some((m) => m.id === sel)) setSel(list[0].id) }, [list, sel])
  const m: M | undefined = list.find((x) => x.id === sel)

  if (!data) return <div className="loading">{error ?? 'Checking missions against other objects and space weather…'}</div>
  return (
    <div className="risk-view">
      <aside className="risk-list">
        <div className="modes">
          <button className={kind === 'satellite' ? 'active' : ''} onClick={() => setKind('satellite')} data-tip="19 tracked public satellites (ISS, GPS, GOES, WGS and more)">Satellites on orbit</button>
          <button className={kind === 'launch' ? 'active' : ''} onClick={() => setKind('launch')} data-tip="Upcoming launches from Launch Library 2">Upcoming launches</button>
        </div>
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
            <button className="risk-toggle" onClick={() => setGlobe(!globe)} data-tip="3D view: object COLAs in magenta, space weather in purple">{globe ? 'Hide globe' : 'Show globe'}</button>
          </div>
          {globe && <MissionGlobe m={m} />}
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
