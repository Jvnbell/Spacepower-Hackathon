import { flareClass, fmtTime, type Assessment } from '../api'

const scaleColor = (n: number | null) => (n == null ? '#30363d' : ['#2ea043', '#d4c62b', '#e3b341', '#f0883e', '#f85149', '#d63cf0'][n])

export default function Conditions({ a }: { a: Assessment }) {
  const { env, scales } = a
  const scale = (k: 'G' | 'R' | 'S', title: string) => (
    <div className="scale" style={{ background: scaleColor(scales[k]) }} title={title}>
      {k}{scales[k] ?? '–'}
    </div>
  )
  const stat = (label: string, value: string) => (
    <div className="stat"><div className="stat-l">{label}</div><div className="stat-v">{value}</div></div>
  )
  return (
    <div className="conditions">
      {scale('G', 'Geomagnetic storms')}{scale('R', 'Radio blackouts')}{scale('S', 'Solar radiation storms')}
      {stat('Kp', env.kp.toFixed(2))}
      {stat('ap (9h)', env.ap.toFixed(0))}
      {stat('F10.7', `${env.f107.toFixed(0)} sfu`)}
      {stat('X-ray', flareClass(env.xray_flux))}
      {stat('>=10 MeV p+', env.proton_pfu == null ? 'n/a' : `${env.proton_pfu.toFixed(1)} pfu`)}
      {stat('>=2 MeV e-', env.electron_pfu == null ? 'n/a' : `${Math.round(env.electron_pfu).toLocaleString()} pfu`)}
      {stat('Solar wind', env.sw_speed == null ? 'n/a' : `${Math.round(env.sw_speed)} km/s`)}
      {stat('Bz', env.bz == null ? 'n/a' : `${env.bz.toFixed(1)} nT`)}
      {env.dst !== undefined && stat('Dst', env.dst == null ? 'n/a' : `${env.dst.toFixed(0)} nT`)}
      {env.tec !== undefined && stat('Peak TEC', env.tec == null ? 'n/a' : `${env.tec.max_tecu.toFixed(0)} TECU`)}
      <div className="src-line">{fmtTime(env.time)} · {env.source}</div>
    </div>
  )
}
