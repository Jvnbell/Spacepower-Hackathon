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
  bz: number | null; source: string; missing?: string[]; assumed?: string[]
  dst?: number | null; dst_min_24h?: number | null
  tec?: { time: string; max_tecu: number; max_lat: number; max_lon: number; median_tecu: number; l1_delay_m: number } | null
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
  refreshTle: () => req<TleRefresh>('/api/tle/refresh', {}),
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

export type SourceStatus = { id: string; label: string; url: string; status: string; fetched_at: string | null; observed?: string | null; error?: string | null }
export type Alert = { id: string; product_id: string; issued: string; headline: string; message: string }
export type LaunchRow = {
  id: string; name: string; net: string; status: string; orbit: string; provider: string; location: string
  date_firm: boolean; insertion_alt_km: number | null; drag_relevant: boolean; severity: number | null; level: string
  kp_max: number | null; confidence?: string; call?: GoCall; call_driver?: string | null
}
export type CoaEval = {
  kp_max: number; kp_max_time: string; g: number; ap_eff: number; confidence: string; alt_km: number; bc: number
  exposure_h: number; severity: number; level: string; density_ratio: number; decay_km_day: number; decay_quiet_km_day: number
  track_error_24h_km: number; altitude_loss_km: number; lifetime_days: number | null; lifetime_quiet_days: number | null
}
export type Coa = {
  id: string; title: string; kind: string; eval: CoaEval | null; summary: string; actions: string[]; tradeoffs: string[]
  feasible: boolean; delay_h: number; alt_delta_km: number; severity: number | null; level: string
}
export type GoCall = 'GO' | 'CAUTION' | 'NO-GO' | null
export type Hazard = { id: string; name: string; severity: number | null; level: string; call: GoCall; detail: string; action: string }
export type LaunchPhase = {
  id: string; name: string; start: string; end: string; t_plus_h: [number, number]; severity: number | null; level: string
  call: GoCall; driver: string | null; action: string; hazards: Hazard[]
}
export type Checkpoint = { label: string; time: string; basis: string; status: 'projected' | 'due' | 'hindsight'; call: GoCall; severity: number | null; driver: string | null }
export type LaunchBriefData = { call: GoCall; severity: number | null; level: string; criteria: Hazard[]; phases: LaunchPhase[]; checkpoints: Checkpoint[]; note: string }
export const CALL_COLORS: Record<string, string> = { GO: '#2ea043', CAUTION: '#f0883e', 'NO-GO': '#f85149' }
export const callColor = (c: GoCall) => (c ? CALL_COLORS[c] : '#30363d')
export type SeriesPoint = { time: string; kp: number; ap: number; kind: string }
export type CoaResult = {
  launch: { id: string; name: string; net: string; window_start: string | null; status: string; orbit: string; provider: string
    rocket: string; pad: string; location: string; date_firm: boolean; insertion_note: string; drag_relevant: boolean }
  status: 'assessed' | 'beyond_horizon' | 'not_applicable'; message?: string; start?: string; alt_km?: number; bc?: number
  exposure_h?: number; forecast_horizon?: string; plan: CoaEval | null; coas: Coa[]; recommended: string | null
  assumptions?: string[]; launch_factors?: string[]; series?: SeriesPoint[]; brief?: LaunchBriefData | null
}
export type RecentGroup = {
  launch_designator: string; launch: { name: string; net: string; orbit: string; provider: string }
  n_objects: number; n_leo: number; severity: number; level: string; action: string; reentering?: boolean
  lowest: { norad_id: number; name: string; object_id: string; epoch: string; perigee_km: number; apogee_km: number; observed_decay_km_day: number }
  forecast: { kp_max: number; ap_eff: number; density_change: number; observed_decay_km_day: number; predicted_decay_km_day: number; track_error_24h_km: number; confidence: string } | null
}
export type CoaParams = { alt_km?: number; bc?: number; exposure_h?: number }

const qs = (p: CoaParams) => {
  const e = Object.entries(p).filter(([, v]) => v != null && !Number.isNaN(v)) as [string, number][]
  return e.length ? '?' + e.map(([k, v]) => `${k}=${v}`).join('&') : ''
}

export const coaApi = {
  sources: () => req<{ noaa: SourceStatus[]; launch: SourceStatus[] }>('/api/sources'),
  alerts: () => req<Alert[]>('/api/alerts'),
  launches: () => req<LaunchRow[]>('/api/launches'),
  launchCoa: (id: string, p: CoaParams = {}) => req<CoaResult>(`/api/launches/${id}/coa${qs(p)}`),
  replayCoa: (id: string) => req<CoaResult>(`/api/coa/replay/${id}`),
  recent: () => req<RecentGroup[]>('/api/recent-objects'),
  historyRange: () => req<{ start: string | null; end: string | null; max_days: number; source: string }>('/api/history/range'),
}

export type TleRefresh = { downloaded: boolean; fetched_at: string | null; error: string | null; next_allowed_s: number | null; offline: boolean }
export type Approach = { other_id: number; other: string; tca: string; range_km: number; speed_km_s: number; max_prob: number | null; level?: string; lat?: number; lon?: number; alt_km?: number; other_line1?: string; other_line2?: string; other_status?: string | null; maneuver?: Maneuver }
export type ManeuverSide = { name: string; can: boolean | null; why: string; kind?: string; operator?: string | null }
export type Maneuver = { own: ManeuverSide; other: ManeuverSide; mover: 'own' | 'other' | 'coordinate' | 'none' | 'ask'; text: string }
export type RiskPart = {
  level: number | null; label: string; summary: string; method?: string; note?: string; count?: number | null; kp?: number | null
  window_start?: string; window_end?: string
  approaches?: Approach[]
  lines?: { id: string; mission: string; level: string; impact: string; action: string }[]
  eval?: CoaEval
}
export type MissionRisk = {
  id: string; kind: 'satellite' | 'launch'; name: string; subtitle: string; net?: string
  track?: { line1: string; line2: string } | { alt_km: number; inc_deg: number; pad_lat: number; pad_lon: number; pad: string | null; band_km: number } | null
  level: number | null; label: string; why: string; action: string; objects: RiskPart; weather: RiskPart
}
export type MissionBoardData = { generated_at: string; missions: MissionRisk[]; thresholds: string[] }
export const missionApi = { board: () => req<MissionBoardData>('/api/missions') }

export type Counterpart = { id: string; name: string; operator: string; approaches: number; close: number; close_per_day: number; members_affected: number; their_affected: number; closest_km: number; level: number; label: string }
export type ConstellationApproach = { member: string; member_id: number; other: string; other_id: number; other_group: string; tca: string; range_km: number; speed_km_s: number }
export type Constellation = {
  id: string; name: string; operator: string; members: number; launched_this_year: number; level: number; label: string; intervention: boolean
  summary: string; action: string; members_affected: number; intra: { approaches: number; close: number }
  counterparts: Counterpart[]; hourly: [number, number][]; closest: ConstellationApproach[]
}
export type ConstellationBoard = {
  status: 'ready' | 'computing' | 'error'; message?: string; error?: string | null; generated_at: string; horizon_h: number
  catalog_fetched_at: string | null; seconds?: number; updating?: boolean; method: string
  thresholds: { high_close_per_day: number; medium_close_per_day: number; medium_any_per_day: number; close_km: number; limit_km: number }
  constellations: Constellation[]
}
export const constellationApi = { board: (s: number, e: number) => req<ConstellationBoard>(`/api/constellations?start_h=${s}&end_h=${e}`) }

export type ChatKind = 'satellite' | 'launch' | 'constellation'
export type ChatMessage = { role: 'user' | 'assistant'; content: string }
export type ChatAnswer = { text: string; generator: string; target: string | null; time_frame: { start: string; end: string; hours: number } | null }
export const chatApi = {
  ask: (b: { kind: ChatKind; target_id: string; window_start?: string; window_end?: string; messages: ChatMessage[] }) => req<ChatAnswer>('/api/chat', b),
}
