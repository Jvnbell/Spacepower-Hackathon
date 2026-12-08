import { callColor, fmtTime, sevColor, type GoCall, type LaunchRow, type RecentGroup } from '../api'

export const STARLINK_ID = 'replay:starlink-2022'

const chip = (sev: number | null, level: string) => (
  <span className="badge" style={{ background: sev == null ? '#30363d' : sevColor(sev), color: sev == null ? '#8b949e' : undefined }}>{level}</span>
)

const callChip = (c: GoCall | undefined, why?: string | null) => (
  <span className="badge" title={why ?? undefined} style={{ background: callColor(c ?? null), color: c ? undefined : '#8b949e' }}>{c ?? 'N/A'}</span>
)

export function LaunchBoard({ rows, selected, onSelect }: { rows: LaunchRow[]; selected: string; onSelect: (id: string) => void }) {
  return (
    <div className="launch-list">
      <table>
        <thead><tr><th>Go/No-Go</th><th>Drag risk</th><th>NET (UTC)</th><th>Launch</th><th>Orbit</th><th>Kp max</th></tr></thead>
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
          <thead><tr><th>Risk</th><th>Launch</th><th>Objects</th><th>Lowest perigee</th><th>Decay now → forecast</th><th>Action</th></tr></thead>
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
