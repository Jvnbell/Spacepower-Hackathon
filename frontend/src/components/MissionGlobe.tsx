import { useEffect, useRef } from 'react'
import * as Cesium from 'cesium'
import 'cesium/Build/Cesium/Widgets/widgets.css'
import { twoline2satrec, propagate, gstime, eciToGeodetic } from 'satellite.js'
import { fmtTime, type MissionRisk } from '../api'
import { RISK_COLORS } from './MissionRisk'

const AURORA = '#bc8cff'
const SAA = '#39c5cf'
const css = (c: string) => Cesium.Color.fromCssColorString(c)
const label = (text: string, big = false, fill = Cesium.Color.WHITE) => ({
  text, font: `${big ? 13 : 12}px sans-serif`, fillColor: fill, showBackground: true,
  backgroundColor: css('#0d1117dd'), pixelOffset: new Cesium.Cartesian2(12, -12),
  horizontalOrigin: Cesium.HorizontalOrigin.LEFT, disableDepthTestDistance: 0,
})

const diamonds = new Map<string, HTMLCanvasElement>()
function diamond(color: string): HTMLCanvasElement {
  let c = diamonds.get(color)
  if (c) return c
  c = document.createElement('canvas')
  c.width = c.height = 32
  const g = c.getContext('2d')!
  g.beginPath(); g.moveTo(16, 2); g.lineTo(30, 16); g.lineTo(16, 30); g.lineTo(2, 16); g.closePath()
  g.fillStyle = color; g.fill(); g.lineWidth = 3; g.strokeStyle = '#ffffff'; g.stroke()
  g.beginPath(); g.moveTo(11, 11); g.lineTo(21, 21); g.moveTo(21, 11); g.lineTo(11, 21); g.lineWidth = 2.5; g.strokeStyle = '#0d1117'; g.stroke()
  diamonds.set(color, c)
  return c
}

type Geo = { lat: number; lon: number; altKm: number }
const POLE_LAT = Cesium.Math.toRadians(80.65)
const POLE_LON = Cesium.Math.toRadians(-72.68)
const magLat = (p: Geo) => {
  const la = Cesium.Math.toRadians(p.lat)
  return Cesium.Math.toDegrees(Math.asin(Math.sin(la) * Math.sin(POLE_LAT) + Math.cos(la) * Math.cos(POLE_LAT) * Math.cos(Cesium.Math.toRadians(p.lon) - POLE_LON)))
}
const auroralEdge = (kp: number) => 66 - 2 * kp
const inAurora = (kp: number) => (p: Geo) => Math.abs(magLat(p)) >= auroralEdge(kp)
const inSaa = (p: Geo) => p.altKm < 2000 && ((p.lat + 27) / 22) ** 2 + ((((p.lon + 540) % 360) - 180 + 50) / 45) ** 2 <= 1

function runs(pts: Geo[], hit: (p: Geo) => boolean): Geo[][] {
  const out: Geo[][] = []
  let cur: Geo[] = []
  for (const p of pts) {
    if (hit(p)) cur.push(p)
    else if (cur.length) { out.push(cur); cur = [] }
  }
  if (cur.length) out.push(cur)
  return out.filter((r) => r.length > 1)
}
const toCart = (r: Geo[]) => r.map((p) => Cesium.Cartesian3.fromDegrees(p.lon, p.lat, p.altKm * 1000))

function orbitNow(line1: string, line2: string): Geo[] {
  const rec = twoline2satrec(line1, line2)
  const now = Date.now()
  const periodMs = ((2 * Math.PI) / rec.no) * 60000
  const path: Geo[] = []
  for (let k = 0; k <= 180; k++) {
    const d = new Date(now + (k / 180) * periodMs)
    const pv = propagate(rec, d)
    if (!pv || !pv.position || typeof pv.position === 'boolean') continue
    const g = eciToGeodetic(pv.position, gstime(d))
    path.push({ lat: Cesium.Math.toDegrees(g.latitude), lon: Cesium.Math.toDegrees(g.longitude), altKm: g.height })
  }
  return path
}

function ringThroughPad(altKm: number, incDeg: number, padLat: number, padLon: number): Geo[] {
  const inc = Cesium.Math.toRadians(Math.max(incDeg, Math.abs(padLat)))
  const lat0 = Cesium.Math.toRadians(padLat)
  const u0 = Math.asin(Math.max(-1, Math.min(1, Math.sin(lat0) / Math.sin(inc))))
  const node = Cesium.Math.toRadians(padLon) - Math.atan2(Math.cos(inc) * Math.sin(u0), Math.cos(u0))
  const pts: Geo[] = []
  for (let k = 0; k <= 180; k++) {
    const u = u0 + (k / 180) * 2 * Math.PI
    pts.push({ lon: Cesium.Math.toDegrees(node + Math.atan2(Math.cos(inc) * Math.sin(u), Math.cos(u))), lat: Cesium.Math.toDegrees(Math.asin(Math.sin(inc) * Math.sin(u))), altKm })
  }
  return pts
}

function weatherLayer(v: Cesium.Viewer, path: Geo[], m: MissionRisk): { aurora: boolean; saa: boolean } {
  const w = m.weather
  const wColor = css(RISK_COLORS[w.label] ?? '#6e7681')
  v.entities.add({ polyline: { positions: toCart(path), width: 14, material: new Cesium.PolylineGlowMaterialProperty({ color: wColor.withAlpha(0.55), glowPower: 0.25 }) } })
  const zones: [string, string, Geo[][]][] = [['aurora', AURORA, w.kp != null ? runs(path, inAurora(w.kp)) : []], ['saa', SAA, runs(path, inSaa)]]
  for (const [id, color, rs] of zones) {
    rs.forEach((r, i) => {
      v.entities.add({ polyline: { positions: toCart(r), width: 9, material: new Cesium.PolylineGlowMaterialProperty({ color: css(color).withAlpha(0.95), glowPower: 0.35 }) } })
      if (i === 0) {
        const mid = r[Math.floor(r.length / 2)]
        v.entities.add({
          position: Cesium.Cartesian3.fromDegrees(mid.lon, mid.lat, mid.altKm * 1000),
          label: label(id === 'aurora' ? `Weather: auroral zone (Kp ${w.kp!.toFixed(1)}, >${auroralEdge(w.kp!).toFixed(0)}° mag lat)` : 'Weather: South Atlantic Anomaly (protons)', false, css(color)),
        })
      }
    })
  }
  return { aurora: zones[0][2].length > 0, saa: zones[1][2].length > 0 }
}

export default function MissionGlobe({ m }: { m: MissionRisk }) {
  const el = useRef<HTMLDivElement>(null)
  const viewer = useRef<Cesium.Viewer | null>(null)

  useEffect(() => {
    if (!el.current) return
    const v = new Cesium.Viewer(el.current, {
      baseLayer: Cesium.ImageryLayer.fromProviderAsync(
        Cesium.TileMapServiceImageryProvider.fromUrl(Cesium.buildModuleUrl('Assets/Textures/NaturalEarthII')),
      ),
      baseLayerPicker: false, geocoder: false, timeline: false, animation: false, homeButton: false,
      sceneModePicker: false, navigationHelpButton: false, fullscreenButton: false, infoBox: false,
      selectionIndicator: false,
    })
    ;(v.cesiumWidget.creditContainer as HTMLElement).style.display = 'none'
    v.scene.globe.enableLighting = false
    viewer.current = v
    return () => { v.destroy(); viewer.current = null }
  }, [])

  useEffect(() => {
    const v = viewer.current
    if (!v) return
    v.entities.removeAll()
    const t = m.track
    let focus: { lon: number; lat: number; alt: number } | null = null
    if (t && 'line1' in t) {
      const path = orbitNow(t.line1, t.line2)
      weatherLayer(v, path, m)
      v.entities.add({ polyline: { positions: toCart(path), width: 2, material: css('#ffffff').withAlpha(0.85) } })
      if (path.length) {
        const p = path[0]
        v.entities.add({ position: Cesium.Cartesian3.fromDegrees(p.lon, p.lat, p.altKm * 1000), point: { pixelSize: 12, color: css('#58a6ff'), outlineColor: Cesium.Color.WHITE, outlineWidth: 2 }, label: label(`${m.name} (now)`, true) })
        focus = { lon: p.lon, lat: p.lat, alt: p.altKm * 1000 }
      }
      const spots = (m.objects.approaches ?? []).filter((a) => a.lat != null)
      spots.forEach((a, i) => {
        const color = RISK_COLORS[a.level ?? 'LOW']
        v.entities.add({
          position: Cesium.Cartesian3.fromDegrees(a.lon!, a.lat!, a.alt_km! * 1000),
          billboard: { image: diamond(color), width: i === 0 ? 30 : 20, height: i === 0 ? 30 : 20, disableDepthTestDistance: 0 },
          label: i < 3 ? label(`Object COLA: ${a.other} · ${a.range_km.toFixed(1)} km · ${fmtTime(a.tca)}`) : undefined,
        })
      })
      if (spots.length) focus = { lon: spots[0].lon!, lat: spots[0].lat!, alt: spots[0].alt_km! * 1000 }
    } else if (t) {
      const pts = ringThroughPad(t.alt_km, t.inc_deg, t.pad_lat, t.pad_lon)
      weatherLayer(v, pts, m)
      v.entities.add({ polyline: { positions: toCart(pts), width: 2, material: new Cesium.PolylineDashMaterialProperty({ color: Cesium.Color.WHITE }) } })
      const c = pts[45]
      v.entities.add({
        position: Cesium.Cartesian3.fromDegrees(c.lon, c.lat, c.altKm * 1000),
        billboard: { image: diamond(RISK_COLORS[m.objects.label] ?? '#6e7681'), width: 24, height: 24, disableDepthTestDistance: 0 },
        label: label(`Object crowding at ${t.alt_km.toFixed(0)} ± ${t.band_km.toFixed(0)} km${m.objects.count != null ? `: ${m.objects.count.toLocaleString()} satellites` : ''}`),
      })
      v.entities.add({
        position: Cesium.Cartesian3.fromDegrees(t.pad_lon, t.pad_lat, 0),
        point: { pixelSize: 11, color: Cesium.Color.WHITE, outlineColor: css('#1f6feb'), outlineWidth: 3 },
        label: label(`Launch site: ${t.pad ?? 'pad'}`, true),
      })
      focus = { lon: t.pad_lon, lat: t.pad_lat, alt: t.alt_km * 1000 }
    }
    if (focus) v.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(focus.lon, Math.max(-60, Math.min(60, focus.lat)), Math.max(2.2e7, focus.alt * 3.2)) })
  }, [m])

  const t = m.track
  const nApp = (m.objects.approaches ?? []).filter((a) => a.lat != null).length
  return (
    <div className="panel risk-globe">
      <div className="globe" ref={el}>
        {t && (
          <div className="globe-key">
            <div className="key-col">
              <div className="key-head">Object COLA <span className="risk-badge" style={{ background: RISK_COLORS[m.objects.label] }}>{m.objects.label}</span></div>
              <div><img src={diamond(RISK_COLORS[m.objects.level == null ? 'NOT ASSESSED' : m.objects.label] ?? '#6e7681').toDataURL()} alt="" />
                {'line1' in t ? `Close approach point (${nApp}), colored by level` : 'Crowding at target altitude'}</div>
            </div>
            <div className="key-col">
              <div className="key-head">Space weather <span className="risk-badge" style={{ background: RISK_COLORS[m.weather.label] }}>{m.weather.label}</span></div>
              <div><i className="glow" style={{ background: RISK_COLORS[m.weather.label] }} />Whole orbit, colored by weather level</div>
              <div><i className="glow" style={{ background: AURORA }} />Auroral zone at {m.weather.kp != null ? `Kp ${m.weather.kp.toFixed(1)}` : 'current Kp'}: GNSS scintillation, charging</div>
              <div><i className="glow" style={{ background: SAA }} />South Atlantic Anomaly: proton upsets (below 2,000 km)</div>
            </div>
          </div>
        )}
      </div>
      <div className="risk-globe-note">
        {!t ? 'No trajectory to show: the target orbit for this mission is not known.'
          : 'line1' in t
            ? <>White line: next orbit from the public TLE. Diamonds are object COLAs: where another catalogued object passes close{nApp === 0 ? ' (none found)' : ''}. The glow is space weather: it affects the whole orbit, so it is shown as a band, with the auroral zone and South Atlantic Anomaly picked out where the orbit crosses them.</>
            : <>Dashed line: an illustrative first orbit at the assumed altitude and inclination ({t.inc_deg.toFixed(0)}°); the real trajectory is not published. The diamond is the object crowding check at that altitude; no specific close approach can be predicted before launch. The glow is the space weather rating for the first days on orbit.</>}
      </div>
    </div>
  )
}
