import { useEffect, useMemo, useState, type ReactNode } from 'react'
import ColaWindow from './ColaWindow'
import RiskChat from './RiskChat'
import { Badge, RISK_COLORS } from './MissionRisk'
import { constellationApi, fmtTime, type Approach, type ConstellationBoard } from '../api'

const HOUR = 3600_000
const DEFAULT_WINDOW_H = 12

export default function ConstellationRisk({ modes }: { modes: ReactNode }) {
  const [data, setData] = useState<ConstellationBoard | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [win, setWin] = useState<[number, number]>([0, DEFAULT_WINDOW_H])
  const [sel, setSel] = useState<string | null>(null)
  const [details, setDetails] = useState(false)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    const t = setTimeout(() => {
      constellationApi.board(win[0], win[1]).then((d) => { setData(d); setErr(null) }).catch((e) => setErr(String(e)))
    }, 250)
    return () => clearTimeout(t)
  }, [win, tick])
  useEffect(() => {
    if (data && data.status === 'ready' && !data.updating) return
    const t = setTimeout(() => setTick((x) => x + 1), 8000)
    return () => clearTimeout(t)
  }, [data])

  const list = data?.status === 'ready' ? data.constellations : []
  const c = list.find((x) => x.id === sel) ?? list[0]
  const t0 = data?.status === 'ready' ? Date.parse(data.generated_at) : 0
  const horizon = data?.status === 'ready' ? data.horizon_h : 24
  const ticks = useMemo<Approach[]>(() => (c?.hourly ?? []).flatMap(([n, close], h) => n ? [{
    other_id: 0, other: `${n} approach(es) under 5 km with other operators' satellites${close ? `, ${close} under 1 km` : ''}`,
    tca: new Date(t0 + (h + 0.5) * HOUR).toISOString(), range_km: 0, speed_km_s: 0, max_prob: null, level: close ? 'HIGH' : 'LOW',
  }] : []), [c, t0])
  const range = (a: number, b: number) => `${fmtTime(new Date(t0 + a * HOUR).toISOString())} → ${fmtTime(new Date(t0 + b * HOUR).toISOString())}`

  return (
    <div className="risk-view">
      <aside className="risk-list">
        {modes}
        {data?.status === 'ready' && (
          <div className="cw-scope" data-tip="Constellation ratings use only the close approaches inside the time window.">
            Constellation ratings for <b>{range(win[0], win[1])}</b>
          </div>
        )}
        <div className="risk-rows">
          {list.map((x) => (
            <button key={x.id} className={`risk-row${x.id === c?.id ? ' active' : ''}`} onClick={() => setSel(x.id)} data-tip={`${x.name} (${x.operator})\n${x.summary}`}>
              <Badge label={x.label} />
              <span><b>{x.name}</b><small>{x.operator} · {x.members.toLocaleString()} satellites</small></span>
            </button>
          ))}
        </div>
      </aside>
      {!data || data.status !== 'ready' || !c ? (
        <div className="loading">{err ?? (data?.status === 'error' ? `Screening failed: ${data.error}` : data?.message ?? 'Loading constellations…')}</div>
      ) : (
        <section className="risk-main">
          <ColaWindow t0={t0} horizon={horizon} win={win} onChange={setWin} approaches={ticks}
            headTip="Only close approaches inside this window count toward the constellation ratings, the list and the tables."
            tickTip={(a) => `${fmtTime(a.tca.slice(0, 13) + ':00:00Z')} hour\n${a.other}`} />
          <div className="risk-banner" style={{ borderColor: RISK_COLORS[c.label] }}>
            <div className="risk-selected">Selected constellation</div>
            <h2>{c.name}</h2>
            <div className="muted">{c.operator} · {c.members.toLocaleString()} satellites in the catalog ({c.launched_this_year.toLocaleString()} launched this year)</div>
            <div className="risk-headline">
              <div className="risk-level" data-tip="The highest rating between this constellation and any other named constellation run by a different operator."><small>Constellation risk</small><Badge label={c.label} big /></div>
              <div className="risk-text">
                <p><b>Other operators:</b> {c.summary}</p>
                <p><b>Own satellites:</b> {c.intra.approaches.toLocaleString()} approaches under 5 km between {c.name} satellites ({c.intra.close.toLocaleString()} under 1 km). {c.operator} coordinates these itself, so they don't count toward the rating.</p>
              </div>
            </div>
            {c.intervention && <div className="const-intervene" data-tip="A HIGH rate of close approaches between two operators' constellations is a coordination problem neither company can solve alone.">Programmatic intervention recommended</div>}
            <div className="risk-action"><b>What to do:</b> {c.action}</div>
          </div>
          <div className="panel">
            <h3>Risk with other constellations</h3>
            <table className="recent const-table">
              <thead><tr>
                <th>Constellation</th><th>Operator</th>
                <th data-tip="Close approaches under 5 km in the window">Under 5 km</th>
                <th data-tip="Close approaches under 1 km in the window">Under 1 km</th>
                <th data-tip={`Under-1 km approaches per day. HIGH at ${data.thresholds.high_close_per_day}+/day, MEDIUM at ${data.thresholds.medium_close_per_day}+/day or ${data.thresholds.medium_any_per_day}+ under 5 km per day`}>Under 1 km / day</th>
                <th data-tip={`${c.name} satellites with at least one approach with this group`}>{c.name} sats</th>
                <th data-tip="Their satellites with at least one approach with this constellation">Their sats</th>
                <th>Closest</th><th>Rating</th>
              </tr></thead>
              <tbody>{c.counterparts.map((p) => (
                <tr key={p.id} className={p.id === 'other' ? 'muted' : ''}>
                  <td>{p.name}</td><td>{p.operator}</td><td>{p.approaches}</td><td>{p.close}</td><td>{p.close_per_day}</td>
                  <td>{p.members_affected}</td><td>{p.their_affected}</td><td>{p.closest_km.toFixed(2)} km</td>
                  <td>{p.id === 'other' ? <span className="muted" data-tip="Unaffiliated satellites from many operators; shown for context, not rated">not rated</span> : <Badge label={p.label} />}</td>
                </tr>
              ))}</tbody>
            </table>
            {!c.counterparts.length && <div className="muted">No approaches under 5 km with other operators' satellites in this window.</div>}
          </div>
          <div className="panel">
            <h3>Closest approaches with other operators</h3>
            <table className="recent">
              <thead><tr><th>Time (TCA)</th><th>{c.name} satellite</th><th>Other satellite</th><th>Group</th><th>Miss distance</th><th>Speed</th></tr></thead>
              <tbody>{c.closest.map((a, i) => (
                <tr key={i}><td>{fmtTime(a.tca)}</td><td>{a.member}</td><td>{a.other}</td><td>{a.other_group}</td><td>{a.range_km.toFixed(2)} km</td><td>{a.speed_km_s.toFixed(1)} km/s</td></tr>
              ))}</tbody>
            </table>
          </div>
          <div className="risk-toggles"><button onClick={() => setDetails(!details)}>{details ? 'Hide' : 'Details: data, method and limits'}</button></div>
          {details && (
            <div className="panel risk-details">
              <div><b>Method:</b> {data.method}</div>
              <div><b>Orbit data:</b> CelesTrak active catalog{data.catalog_fetched_at ? ` downloaded ${fmtTime(data.catalog_fetched_at)}` : ''}. Screened {fmtTime(data.generated_at)}{data.seconds != null ? ` in ${data.seconds} s` : ''}; refreshed every 2 h or when the catalog changes.</div>
              <h3 style={{ marginTop: 12 }}>How the levels are set</h3>
              <ul>
                <li>Each pair of named constellations run by different operators is rated on its approaches inside the window, scaled to a per-day rate.</li>
                <li>HIGH: {data.thresholds.high_close_per_day} or more approaches under {data.thresholds.close_km} km per day. Flags programmatic intervention with both operators.</li>
                <li>MEDIUM: {data.thresholds.medium_close_per_day} or more under {data.thresholds.close_km} km per day, or {data.thresholds.medium_any_per_day} or more under {data.thresholds.limit_km} km per day.</li>
                <li>LOW: any approach under {data.thresholds.limit_km} km. NONE: no approaches.</li>
                <li>A constellation's rating is its worst pair. Approaches within one constellation and with unaffiliated satellites are shown but not rated.</li>
              </ul>
              <div className="muted">Planning defaults for a screening aid built on public data; not an official conjunction assessment.</div>
            </div>
          )}
          <RiskChat kind="constellation" targetId={c.id} name={c.name}
            window={[new Date(t0 + win[0] * HOUR).toISOString(), new Date(t0 + win[1] * HOUR).toISOString()]} />
        </section>
      )}
    </div>
  )
}
