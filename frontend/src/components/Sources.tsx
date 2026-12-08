import { useState } from 'react'
import { fmtTime, type Alert, type SourceStatus } from '../api'

const color = (s: string) => (s.startsWith('live') || s === 'cache (fresh)' ? '#2ea043' : s.startsWith('cache') ? '#d4c62b' : '#f85149')

export function SourceHealth({ noaa, launch }: { noaa: SourceStatus[]; launch: SourceStatus[] }) {
  const all = [...noaa, ...launch]
  return (
    <div className="panel">
      <h3>Data sources</h3>
      <div className="sources">
        {all.map((s) => (
          <a key={s.id} href={s.url} target="_blank" rel="noreferrer" data-tip={`${s.label}: ${s.status}${s.error ? `\nError: ${s.error}` : ''}\nGreen = live or fresh cache, yellow = stale cache, red = unavailable.\nClick to open the source.`}>
            <i style={{ background: color(s.status) }} />{s.label}
            <span className="muted small"> {s.status}{s.observed ? ` · obs ${fmtTime(s.observed.replace(' ', 'T'))}` : ''}</span>
          </a>
        ))}
      </div>
      <div className="muted small">Missing feeds are shown as n/a or "not assessed", never as nominal.</div>
    </div>
  )
}

export function Alerts({ alerts }: { alerts: Alert[] }) {
  const [open, setOpen] = useState<string | null>(null)
  return (
    <div className="panel">
      <h3>NOAA alerts <span className="muted small">last 24 h + unexpired warnings</span></h3>
      {alerts.length === 0 && <span className="muted">No active NOAA messages.</span>}
      {alerts.map((a) => (
        <div key={a.id} className="alert-row">
          <button className="why" onClick={() => setOpen(open === a.id ? null : a.id)}>{a.headline}</button>
          <span className="muted small"> {fmtTime(a.issued)}</span>
          {open === a.id && <pre className="alert-msg">{a.message}</pre>}
        </div>
      ))}
    </div>
  )
}
