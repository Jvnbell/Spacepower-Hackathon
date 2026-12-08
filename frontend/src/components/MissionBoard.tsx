import { useState } from 'react'
import { sevColor, type Mission } from '../api'
import { levelTip } from '../tips'

type Props = {
  missions: Mission[]
  decisions: Record<string, 'approve' | 'reject'>
  onDecide: (m: Mission, d: 'approve' | 'reject') => void
  onFocus: (ids: number[]) => void
}

function Card({ m, decision, onDecide, onFocus }: { m: Mission; decision?: 'approve' | 'reject'; onDecide: Props['onDecide']; onFocus: Props['onFocus'] }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="card" style={{ borderLeftColor: sevColor(m.severity) }}>
      <div className="card-head" onClick={() => onFocus(m.assets)} data-tip="Click to highlight the affected satellites on the globe">
        <span className="badge" data-tip={levelTip(m.level)} style={{ background: sevColor(m.severity) }}>{m.level}</span>
        <span className="card-title">{m.mission}</span>
        <span className="conf" data-tip="Confidence: how directly the inputs measure this impact (observed now vs forecast or proxy).">{m.confidence}</span>
      </div>
      <div className="impact">{m.impact}</div>
      {m.severity > 0 && (
        <div className="action">
          <div className="label">Recommended action</div>
          <div>{m.action}</div>
          <div className="decide">
            {decision ? (
              <span className={`decided ${decision}`}>{decision === 'approve' ? 'Approved' : 'Rejected'} - logged</span>
            ) : (
              <>
                <button className="ok" onClick={() => onDecide(m, 'approve')} data-tip="Accept the recommended action and log it with your operator ID">Approve</button>
                <button className="no" onClick={() => onDecide(m, 'reject')} data-tip="Decline the recommended action and log it with your operator ID">Reject</button>
              </>
            )}
          </div>
        </div>
      )}
      <button className="why" onClick={() => setOpen(!open)} data-tip="Show the rules, inputs and sources behind this rating">{open ? 'Hide reasoning' : 'Why?'}</button>
      {open && (
        <div className="reasoning">
          <ul>{m.reasoning.map((r) => <li key={r}>{r}</li>)}</ul>
          <table>
            <tbody>
              {m.inputs.map((i) => (
                <tr key={i.name}><td>{i.name}</td><td><b>{i.value}</b> {i.unit}</td><td className="src">{i.source}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

export default function MissionBoard({ missions, decisions, onDecide, onFocus }: Props) {
  return (
    <div className="board">
      {missions.map((m) => <Card key={m.id} m={m} decision={decisions[m.id]} onDecide={onDecide} onFocus={onFocus} />)}
    </div>
  )
}
