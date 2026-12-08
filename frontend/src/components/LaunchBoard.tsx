import { callColor, fmtTime, sevColor, type GoCall, type LaunchRow, type RecentGroup } from '../api'
import { callTip, levelTip } from '../tips'

export const STARLINK_ID = 'replay:starlink-2022'

const chip = (sev: number | null, level: string) => (
  <span className="badge" data-tip={levelTip(level)} style={{ background: sev == null ? '#30363d' : sevColor(sev), color: sev == null ? '#8b949e' : undefined }}>{level}</span>
)

const callChip = (c: GoCall | undefined, why?: string | null) => (
  <span className="badge" data-tip={callTip(c, why)} style={{ background: callColor(c ?? null), color: c ? undefined : '#8b949e' }}>{c ?? 'N/A'}</span>
)

export function LaunchBoard({ rows, selected, onSelect }: { rows: LaunchRow[]; selected: string; onSelect: (id: string) => void }) {
  return (
    <div className="launch-list">
      <table>
        <thead><tr><th data-tip="Space weather launch call across GNSS, comms, avionics upsets, drag and charging">Go/No-Go</th><th data-tip="Drag risk for the first 72 h at the assumed insertion altitude">Drag risk</th><th data-tip="No earlier than: the published launch time in UTC. TBD means the date is a placeholder.">NET (UTC)</th><th>Launch</th><th data-tip="Target orbit and assumed insertion altitude">Orbit</th><th data-tip="Highest forecast Kp during the exposure window">Kp max</th></tr></thead>
        <tbody>
          <tr className={selected === STARLINK_ID ? 'sel' : ''} onClick={() => onSelect(STARLINK_ID)}>
            <td>{callChip('NO-GO', 'Insertion-orbit drag')}</td><td>{chip(3, 'REPLAY')}</td><td>2022-02-03 18:13Z</td><td><b>Starlink Group 4-7</b> <span className="muted">(historical, ~210 km)</span></td><td>LEO</td><td>5.3</td>
          </tr>
          {rows.map((r) => (
            <tr key={r.id} className={selected === r.id ? 'sel' : ''} onClick={() => onSelect(r.id)}>
              <td>{callChip(r.call, r.call_driver)}</td>
              <td>{chip(r.severity, r.level)}</td>
              <td>{fmtTime(r.net)}{!r.date_firm && <span className="warn"> TBD</span>}</td>
              <td>{r.name}<div className="muted small">{r.provider} · {r.location}</div></td>
              <td>{r.orbit}{r.insertion_alt_km ? <span className="muted small"> ~{r.insertion_alt_km.toFixed(0)} km</span> : null}</td>
              <td>{r.kp_max?.toFixed(1) ?? '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function RecentObjects({ groups }: { groups: RecentGroup[] }) {
  return (
    <div className="panel">
      <h3>Recently launched objects × 72 h forecast <span className="muted small">CelesTrak TLE + Launch Library 2</span></h3>
      <div className="recent">
        <table>
          <thead><tr><th data-tip="Drag risk to objects from recent launches over the next 72 h">Risk</th><th>Launch</th><th data-tip="Catalogued objects from this launch">Objects</th><th data-tip="Lowest perigee among them: most exposed to drag">Lowest perigee</th><th data-tip="Observed decay from element sets vs decay predicted under the forecast">Decay now → forecast</th><th>Action</th></tr></thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.launch_designator}>
                <td>{chip(g.severity, g.level)}</td>
                <td>{g.launch.name}<div className="muted small">{g.launch_designator} · {g.launch.net.slice(0, 10)}</div></td>
                <td>{g.n_objects}</td>
                <td>{g.lowest.perigee_km.toFixed(0)} km<div className="muted small">{g.lowest.name}</div></td>
                <td>{g.forecast ? `${g.forecast.observed_decay_km_day.toFixed(2)} → ${g.forecast.predicted_decay_km_day.toFixed(2)} km/d` : '–'}
                  {g.forecast && <div className="muted small">track err {g.forecast.track_error_24h_km.toFixed(1)} km/24h</div>}</td>
                <td className="small">{g.action}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
