import { LEVELS, fmtTime, sevColor } from '../api'

export type TPoint = { time: string; kp: number; sev: number; kind?: string }
type Mark = { time: string; label: string; color: string }
type Props = { points: TPoint[]; index?: number; onIndex?: (i: number) => void; marks?: Mark[]; sevLabel: string }

const W = 1000, H = 150, TOP = 18, BAR_H = 90, STRIP_Y = 116

const gColor = (kp: number) => (kp >= 8.5 ? '#d63cf0' : kp >= 7.5 ? '#f85149' : kp >= 6.5 ? '#f0883e' : kp >= 5.5 ? '#e3b341' : kp >= 4.5 ? '#d4c62b' : '#3b82c4')

export default function Timeline({ points, index, onIndex, marks = [], sevLabel }: Props) {
  if (!points.length) return null
  const t0 = Date.parse(points[0].time)
  const t1 = Date.parse(points[points.length - 1].time) + 3 * 3600e3
  const x = (t: string) => ((Date.parse(t) - t0) / (t1 - t0)) * W
  const bw = W / points.length
  return (
    <svg className="timeline" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
      {[5, 7, 9].map((k) => (
        <g key={k}>
          <line x1={0} x2={W} y1={TOP + BAR_H * (1 - k / 9)} y2={TOP + BAR_H * (1 - k / 9)} stroke="#30363d" strokeDasharray="4 4" />
          <text x={4} y={TOP + BAR_H * (1 - k / 9) - 2} className="tl-axis">G{k - 4}</text>
        </g>
      ))}
      {points.map((p, i) => {
        const h = Math.max(2, (p.kp / 9) * BAR_H)
        return (
          <g key={p.time} onClick={() => onIndex?.(i)} style={{ cursor: onIndex ? 'pointer' : 'default' }}
            data-tip={`${fmtTime(p.time)} · Kp ${p.kp.toFixed(1)}${p.kp >= 5 ? ` (G${Math.min(5, Math.floor(p.kp) - 4)})` : ''} · ${p.kind ?? 'observed'}${sevLabel ? `\n${sevLabel}: ${LEVELS[p.sev] ?? ''}` : ''}${onIndex ? '\nClick to jump here.' : ''}`}>
            <rect x={i * bw} y={0} width={bw} height={H} fill="transparent" />
            <rect x={i * bw + 1} y={TOP + BAR_H - h} width={bw - 2} height={h} fill={gColor(p.kp)}
              opacity={p.kind === 'predicted' || p.kind === 'outlook' ? 0.45 : i === index ? 1 : 0.8} />
            <rect x={i * bw} y={STRIP_Y} width={bw} height={10} fill={sevColor(p.sev)} />
          </g>
        )
      })}
      <text x={W - 4} y={STRIP_Y - 3} textAnchor="end" className="tl-axis">{sevLabel}</text>
      {marks.map((m, i) => {
        const right = i % 2 === 1
        return (
          <g key={m.time + m.label}>
            <line x1={x(m.time)} x2={x(m.time)} y1={TOP - 6} y2={STRIP_Y + 10} stroke={m.color} strokeWidth={2} />
            <text x={x(m.time) + (right ? 4 : -4)} y={TOP - 8} textAnchor={right ? 'start' : 'end'} className="tl-mark" fill={m.color}>{m.label}</text>
          </g>
        )
      })}
      {index !== undefined && (
        <rect x={index * bw} y={TOP - 4} width={bw} height={STRIP_Y - TOP + 18} fill="none" stroke="#fff" strokeWidth={2} />
      )}
      {points.filter((_, i) => i % 8 === 0).map((p) => (
        <text key={p.time} x={x(p.time) + 2} y={H - 4} className="tl-axis">{p.time.slice(5, 10)}</text>
      ))}
    </svg>
  )
}
