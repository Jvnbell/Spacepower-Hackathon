import { fmtTime, type Approach } from '../api'
import { RISK_COLORS } from './MissionRisk'

const H = 3600_000
const toInput = (t: number) => new Date(t).toISOString().slice(0, 16)
const PRESETS: [string, number][] = [['Next 6 h', 6], ['Next 12 h', 12], ['Next 24 h', 24], ['3 days', 72]]

export default function ColaWindow({ t0, horizon, win, onChange, approaches, tickTip, headTip }: {
  t0: number; horizon: number; win: [number, number]; onChange: (w: [number, number]) => void; approaches: Approach[]
  tickTip?: (a: Approach) => string; headTip?: string
}) {
  const [s, e] = win
  const pct = (h: number) => `${(100 * h) / horizon}%`
  const set = (a: number, b: number) => onChange([Math.max(0, Math.min(a, b - 1)), Math.min(horizon, Math.max(b, a + 1))])
  const fromInput = (v: string) => Math.round((Date.parse(`${v}:00Z`) - t0) / H)
  const days = Math.floor(horizon / 24)
  return (
    <div className="cola-window">
      <div className="cw-head">
        <b data-tip={headTip ?? 'Only close approaches inside this window count toward the object COLA rating, the combined risk, the satellite list and the globe.'}>Collision (COLA) time window</b>
        <span className="muted">Drag the handles to focus on the period you care about</span>
        <div className="cw-presets">
          {PRESETS.filter(([, h]) => h < horizon).map(([l, h]) => (
            <button key={l} className={s === 0 && e === h ? 'active' : ''} onClick={() => onChange([0, h])} data-tip={`From now to ${fmtTime(new Date(t0 + h * H).toISOString())}`}>{l}</button>
          ))}
          <button className={s === 0 && e === horizon ? 'active' : ''} onClick={() => onChange([0, horizon])}
            data-tip={`Everything in the CelesTrak SOCRATES list, through ${fmtTime(new Date(t0 + horizon * H).toISOString())}`}>{days >= 2 ? `All ${days} days` : `All ${horizon} h`}</button>
        </div>
      </div>
      <div className="cw-track">
        <div className="cw-rail" />
        <div className="cw-sel" style={{ left: pct(s), width: pct(e - s) }} />
        {approaches.map((a, i) => {
          const h = (Date.parse(a.tca) - t0) / H
          if (h < 0 || h > horizon) return null
          const inWin = h >= s && h <= e
          return <span key={i} className="cw-tick" style={{ left: pct(h), background: RISK_COLORS[a.level ?? 'LOW'], opacity: inWin ? 1 : 0.35 }}
            data-tip={tickTip ? `${tickTip(a)}${inWin ? '' : '\nOutside the selected window'}` : `Object COLA: ${a.level ?? 'LOW'}\n${a.other}\n${fmtTime(a.tca)} · ${a.range_km.toFixed(2)} km${inWin ? '' : '\nOutside the selected window'}`} />
        })}
        <input type="range" min={0} max={horizon} step={1} value={s} onChange={(ev) => set(+ev.target.value, e)} aria-label="Window start" />
        <input type="range" min={0} max={horizon} step={1} value={e} onChange={(ev) => set(s, +ev.target.value)} aria-label="Window end" />
        {Array.from({ length: days + 1 }, (_, d) => (
          <span key={d} className="cw-lab" style={{ left: pct(d * 24) }}>{d === 0 ? 'Now' : `+${d} d`}</span>
        ))}
      </div>
      <div className="cw-inputs">
        <span>From</span>
        <input type="datetime-local" step={3600} value={toInput(t0 + s * H)} min={toInput(t0)} max={toInput(t0 + horizon * H)}
          onChange={(ev) => ev.target.value && set(fromInput(ev.target.value), e)} data-tip="Window start (UTC)" />
        <span>to</span>
        <input type="datetime-local" step={3600} value={toInput(t0 + e * H)} min={toInput(t0)} max={toInput(t0 + horizon * H)}
          onChange={(ev) => ev.target.value && set(s, fromInput(ev.target.value))} data-tip="Window end (UTC)" />
        <span className="muted">UTC · {e - s} h selected</span>
        <span className="cw-legend muted">Ticks = close approaches
          {(['HIGH', 'MEDIUM', 'LOW'] as const).map((l) => <span key={l}><i style={{ background: RISK_COLORS[l] }} />{l}</span>)}
        </span>
      </div>
    </div>
  )
}
