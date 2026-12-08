import { useState } from 'react'
import { callColor, fmtTime, sevColor, type Hazard, type LaunchBriefData, type LaunchPhase } from '../api'

const Call = ({ c, big }: { c: LaunchBriefData['call']; big?: boolean }) => (
  <span className={`badge${big ? ' call-big' : ''}`} style={{ background: callColor(c), color: c ? undefined : '#8b949e' }}>{c ?? 'NOT ASSESSED'}</span>
)

const span = (h: number) => (h < 1 ? `${Math.round(h * 60)} min` : `${+h.toFixed(1)} h`)

function HazardRow({ h }: { h: Hazard }) {
  return (
    <tr>
      <td><Call c={h.call} /></td>
      <td><b>{h.name}</b><div className="muted small">{h.detail}</div>{h.severity != null && h.severity >= 2 && <div className="small">→ {h.action}</div>}</td>
    </tr>
  )
}

function Phase({ p, open, onClick }: { p: LaunchPhase; open: boolean; onClick: () => void }) {
  return (
    <div className={`phase${open ? ' open' : ''}`} onClick={onClick} style={{ borderTopColor: p.severity == null ? '#30363d' : sevColor(p.severity) }}>
      <div className="phase-name">{p.name}</div>
      <div className="muted small">T+{span(p.t_plus_h[0])} → T+{span(p.t_plus_h[1])}</div>
      <Call c={p.call} />
      {p.driver && <div className="small">{p.driver}</div>}
    </div>
  )
}

export default function LaunchBrief({ b }: { b: LaunchBriefData }) {
  const [sel, setSel] = useState(() => Math.max(0, b.phases.findIndex((p) => p.severity === b.severity)))
  const phase = b.phases[sel]
  return (
    <div className="panel launch-brief">
      <h3>Launch Go/No-Go · space weather</h3>
      <div className="brief-head">
        <Call c={b.call} big />
        <div className="checkpoints">
          {b.checkpoints.map((c) => (
            <div key={c.label} className="checkpoint" title={c.basis}>
              <div className="label">{c.label} · {c.status}</div>
              <Call c={c.call} />
              <div className="muted small">{fmtTime(c.time)}</div>
            </div>
          ))}
        </div>
      </div>
      <table className="criteria"><tbody>{b.criteria.map((h) => <HazardRow key={h.id} h={h} />)}</tbody></table>
      <div className="label" style={{ marginTop: 8 }}>Mission phases (click for detail)</div>
      <div className="phases">{b.phases.map((p, i) => <Phase key={p.id} p={p} open={i === sel} onClick={() => setSel(i)} />)}</div>
      {phase && (
        <div className="phase-detail">
          <div className="small"><b>{phase.name}</b> · {fmtTime(phase.start)} → {fmtTime(phase.end)} · <b>Action:</b> {phase.action}</div>
          <table className="criteria"><tbody>{phase.hazards.map((h) => <HazardRow key={h.id} h={h} />)}</tbody></table>
        </div>
      )}
      <div className="muted small">{b.checkpoints[0]?.status === 'hindsight' ? b.checkpoints[0].basis + '. ' : ''}{b.note}</div>
    </div>
  )
}
