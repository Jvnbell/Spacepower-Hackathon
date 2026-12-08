import { useState } from 'react'
import { fmtTime, sevColor, type Coa, type CoaResult } from '../api'
import LaunchBrief from './LaunchBrief'
import { levelTip } from '../tips'

type Props = {
  r: CoaResult
  decisions: Record<string, 'approve' | 'reject'>
  onDecide: (c: Coa, d: 'approve' | 'reject') => void
}

function CoaCard({ c, rec, decision, onDecide }: { c: Coa; rec: boolean; decision?: 'approve' | 'reject'; onDecide: Props['onDecide'] }) {
  const [open, setOpen] = useState(rec)
  const e = c.eval
  return (
    <div className={`card coa ${c.feasible ? '' : 'dim'}`} style={{ borderLeftColor: c.severity == null ? '#30363d' : sevColor(c.severity) }}>
      <div className="card-head" onClick={() => setOpen(!open)}>
        <span className="badge" data-tip={c.feasible ? `Modeled drag risk if you take this option. ${levelTip(c.level)}` : 'Not feasible within the forecast horizon or limits.'} style={{ background: c.severity == null || !c.feasible ? '#30363d' : sevColor(c.severity) }}>{c.feasible ? c.level : 'N/A'}</span>
        <span className="card-title">{c.id} · {c.title}</span>
        {rec && <span className="rec" data-tip="Lowest modeled risk among feasible options, ties broken by cost: proceed < mitigate < short slip < raise < long slip.">RECOMMENDED</span>}
      </div>
      <div className="impact">{c.summary}</div>
      {c.feasible && e && (
        <div className="coa-stats">
          <span data-tip="Insertion altitude for this option"><b>{e.alt_km.toFixed(0)}</b> km</span>
          <span data-tip="Highest forecast Kp during the exposure window">Kp max <b>{e.kp_max.toFixed(1)}</b></span>
          <span data-tip="Air density relative to a quiet day at this altitude (NRLMSIS 2.1)">density <b>{e.density_ratio.toFixed(2)}×</b></span>
          <span data-tip="Average altitude lost per day during exposure">decay <b>{e.decay_km_day.toFixed(1)}</b> km/d</span>
          <span data-tip="Position error after 24 h if tracking ignores storm drag">track err <b>{e.track_error_24h_km.toFixed(0)}</b> km/24h</span>
          {e.lifetime_days != null && <span data-tip="Estimated days until re-entry if the spacecraft never raises its orbit">lifetime <b>{e.lifetime_days.toFixed(0)}</b> d</span>}
        </div>
      )}
      {c.feasible && open && (
        <div className="reasoning">
          {c.actions.length > 0 && <><div className="label">Actions</div><ul>{c.actions.map((a) => <li key={a}>{a}</li>)}</ul></>}
          {c.tradeoffs.length > 0 && <><div className="label">Tradeoffs</div><ul>{c.tradeoffs.map((a) => <li key={a}>{a}</li>)}</ul></>}
          {e && <div className="src">{e.confidence} · exposure {e.exposure_h} h · ap {e.ap_eff} · BC {e.bc}</div>}
        </div>
      )}
      {c.feasible && (
        <div className="decide">
          {decision ? <span className={`decided ${decision}`}>{decision === 'approve' ? 'Approved' : 'Rejected'} - logged</span> : (
            <>
              <button className="ok" onClick={() => onDecide(c, 'approve')} data-tip="Choose this course of action and log it">Approve</button>
              <button className="no" onClick={() => onDecide(c, 'reject')} data-tip="Reject this course of action and log it">Reject</button>
            </>
          )}
          <button className="why" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Details'}</button>
        </div>
      )}
    </div>
  )
}

export default function CoaBoard({ r, decisions, onDecide }: Props) {
  const l = r.launch
  return (
    <div className="coa-board">
      <div className="panel">
        <h3>{l.name}</h3>
        <div className="muted small">{l.rocket} · {l.provider} · {l.location} · {l.orbit}</div>
        <div className="small">{r.start ? fmtTime(r.start) : l.net && fmtTime(l.net)} {!l.date_firm && <span className="warn">date not firm</span>} · {l.status}</div>
        <div className="small muted">{l.insertion_note}</div>
      </div>
      {r.brief && <LaunchBrief b={r.brief} />}
      {r.status !== 'assessed' && <div className="callout info">{r.message}</div>}
      {r.coas.map((c) => <CoaCard key={c.id} c={c} rec={c.id === r.recommended} decision={decisions[c.id]} onDecide={onDecide} />)}
      {(r.launch_factors?.length ?? 0) > 0 && (
        <div className="panel"><h3>Other launch-day factors</h3><ul className="small">{r.launch_factors!.map((f) => <li key={f}>{f}</li>)}</ul></div>
      )}
      {r.assumptions && (
        <div className="panel"><h3>Assumptions</h3><ul className="small muted">{r.assumptions.map((a) => <li key={a}>{a}</li>)}</ul></div>
      )}
    </div>
  )
}
