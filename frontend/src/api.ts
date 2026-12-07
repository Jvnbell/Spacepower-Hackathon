export type Input = { name: string; value: string | number; unit: string; source: string }
export type Mission = {
  id: string; mission: string; severity: number; level: string; headline: string; impact: string
  action: string; reasoning: string[]; inputs: Input[]; assets: number[]; confidence: string
}
export type Drag = {
  alt_km: number; density_ratio: number; decay_quiet_m_per_day: number; decay_now_m_per_day: number
  track_error_24h_km: number; track_error_72h_km: number; lifetime_quiet_days?: number; lifetime_now_days?: number
  severity: number
}
export type AssetState = {
  norad_id: number; name: string; role: string; mission: string; regime: string; alt_km: number
  severity: number; drag: Drag | null
}
export type Env = {
  time: string; kp: number; ap: number; f107: number; f107a: number; xray_flux: number | null
  proton_pfu: number | null; electron_pfu: number | null; sw_speed: number | null; sw_density: number | null
  bz: number | null; source: string
}
export type Assessment = {
  env: Env; scales: { G: number; R: number | null; S: number | null }
  overall: { severity: number; level: string }; missions: Mission[]; assets: AssetState[]; brief: string
}
export type Outlook = {
  peak_kp: number | null; peak_time: string | null; lead_hours: number | null; source: string
  days: { date: string; r1_r2_prob: number | null; r3_plus_prob: number | null; s1_plus_prob: number | null; g_scale: number | null }[]
}
export type KpPoint = { time: string; kp: number; kind: string }
export type Live = Assessment & { outlook: Outlook; forecast_peak: Assessment | null; kp_series: KpPoint[] }
export type DeploymentAsset = { norad_id: number; name: string; alt_km: number; inc_deg: number; deploy_time: string }
export type Step = {
  time: string; kp: number; g: number; overall: number; missions: Record<string, number>
  deployment: Drag | null; orbit_severity: number
}
export type Timeline = {
  id: string; title: string; summary: string; annotations: { time: string; label: string }[]; sources: string[]
  deployment_asset: DeploymentAsset | null; steps: Step[]; first_high_drag_flag: string | null
  lead_hours_before_deploy: number | null
}
export type EventMeta = { id: string; title: string; start: string; end: string; summary: string }
export type CatalogAsset = {
  norad_id: number; name: string; role: string; line1: string; line2: string; inc_deg: number
  alt_km: number; regime: string; mission: string
}
export type WhatIfInput = { kp: number; xray_flux: number | null; proton_pfu: number | null; electron_pfu: number | null }
export type Decision = { mission_id: string; decision: 'approve' | 'reject'; operator: string; level: string; action: string; context: string; recorded_at?: string; note?: string }

async function req<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  if (!r.ok) throw new Error(`${path}: ${r.status}`)
  return r.json() as Promise<T>
}

export const api = {
  live: () => req<Live>('/api/live'),
  assets: () => req<CatalogAsset[]>('/api/assets'),
  events: () => req<EventMeta[]>('/api/events'),
  replay: (id: string) => req<Timeline>(`/api/replay/${id}`),
  replayStep: (id: string, i: number) => req<Assessment>(`/api/replay/${id}/${i}`),
  whatif: (w: WhatIfInput) => req<Assessment>('/api/whatif', w),
  brief: (b: { mode: string; event_id?: string; index?: number; whatif?: WhatIfInput }) =>
    req<{ text: string; generator: string }>('/api/brief', b),
  decide: (d: Decision) => req<Decision>('/api/decisions', d),
  decisions: () => req<Decision[]>('/api/decisions'),
}

export const LEVELS = ['NOMINAL', 'WATCH', 'ELEVATED', 'HIGH', 'SEVERE']
export const SEV_COLORS = ['#2ea043', '#d4c62b', '#f0883e', '#f85149', '#d63cf0']
export const sevColor = (s: number) => SEV_COLORS[Math.max(0, Math.min(4, s))]
export const fmtTime = (iso: string) => iso.slice(0, 16).replace('T', ' ') + 'Z'

export function flareClass(f: number | null): string {
  if (f == null) return 'n/a'
  for (const [l, b] of [['X', 1e-4], ['M', 1e-5], ['C', 1e-6], ['B', 1e-7]] as const) if (f >= b) return `${l}${(f / b).toFixed(1)}`
  return `A${(f / 1e-8).toFixed(1)}`
}
