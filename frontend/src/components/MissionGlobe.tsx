import { useEffect, useRef, useState } from 'react'
import * as Cesium from 'cesium'
import 'cesium/Build/Cesium/Widgets/widgets.css'
import { twoline2satrec, propagate, gstime, eciToGeodetic } from 'satellite.js'
import { fmtTime, type MissionRisk } from '../api'
import { RISK_COLORS } from './MissionRisk'
import { hideTip, showTip } from '../tooltip'
import GlobeZoom, { enableZoom } from './GlobeZoom'

export const OBJECT_COLOR = '#ff0000'
export const WEATHER_COLOR = '#9b5cff'
const AURORA = '#bbff00'
const SAA = '#006027'
const WEATHER_WIDTH: Record<string, number> = { NONE: 8, LOW: 12, MEDIUM: 18, HIGH: 26 }
const OBJECT_SIZE: Record<string, number> = { NONE: 16, LOW: 18, MEDIUM: 24, HIGH: 30 }
const css = (c: string) => Cesium.Color.fromCssColorString(c)
const label = (text: string, big = false, fill = Cesium.Color.WHITE) => ({
  text, font: `${big ? 13 : 12}px sans-serif`, fillColor: fill, showBackground: true,
  backgroundColor: css('#0d1117dd'), pixelOffset: new Cesium.Cartesian2(12, -12),
  horizontalOrigin: Cesium.HorizontalOrigin.LEFT, disableDepthTestDistance: 0,
})

const diamonds = new Map<string, HTMLCanvasElement>()
function diamond(ring: string): HTMLCanvasElement {
  const color = OBJECT_COLOR
  let c = diamonds.get(ring)
  if (c) return c
  c = document.createElement('canvas')
  c.width = c.height = 32
  const g = c.getContext('2d')!
  g.beginPath(); g.moveTo(16, 2); g.lineTo(30, 16); g.lineTo(16, 30); g.lineTo(2, 16); g.closePath()
  g.fillStyle = color; g.fill(); g.lineWidth = 4; g.strokeStyle = ring; g.stroke()
  g.beginPath(); g.moveTo(11, 11); g.lineTo(21, 21); g.moveTo(21, 11); g.lineTo(11, 21); g.lineWidth = 2.5; g.strokeStyle = '#0d1117'; g.stroke()
  diamonds.set(ring, c)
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

function orbitNow(line1: string, line2: string, win?: [number, number]): Geo[] {
  const rec = twoline2satrec(line1, line2)
  const periodMs = ((2 * Math.PI) / rec.no) * 60000
  const [a, b] = win ?? [Date.now(), Date.now() + periodMs]
  const n = Math.min(4000, Math.max(180, Math.ceil((b - a) / 30000)))
  const path: Geo[] = []
  for (let k = 0; k <= n; k++) {
    const d = new Date(a + (k / n) * (b - a))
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

type Tips = WeakMap<Cesium.Entity, string>

function weatherLayer(v: Cesium.Viewer, path: Geo[], m: MissionRisk, tips: Tips): { aurora: boolean; saa: boolean } {
  const w = m.weather
  const glow = v.entities.add({ polyline: { positions: toCart(path), width: WEATHER_WIDTH[w.label] ?? 8, material: new Cesium.PolylineGlowMaterialProperty({ color: css(WEATHER_COLOR).withAlpha(w.level == null ? 0.25 : 0.6), glowPower: 0.25 }) } })
  tips.set(glow, `Space weather along the orbit: ${w.label}\n${w.summary}\nBand width grows with the weather level.`)
  const zones: [string, string, Geo[][]][] = [['aurora', AURORA, w.kp != null ? runs(path, inAurora(w.kp)) : []], ['saa', SAA, runs(path, inSaa)]]
  for (const [id, color, rs] of zones) {
    rs.forEach((r, i) => {
      const seg = v.entities.add({ polyline: { positions: toCart(r), width: 12, material: new Cesium.PolylineGlowMaterialProperty({ color: css(color).withAlpha(0.95), glowPower: 0.35 }) } })
      tips.set(seg, id === 'aurora'
        ? `Space weather: auroral zone\nOrbit crosses above ${auroralEdge(w.kp!).toFixed(0)}° magnetic latitude (edge set by Kp ${w.kp!.toFixed(1)}; moves equatorward as Kp rises).\nEffects: GNSS scintillation, surface charging, particle precipitation and extra drag heating.`
        : 'Space weather: South Atlantic Anomaly\nThe inner radiation belt dips lowest here. Most LEO single-event upsets, star-tracker hits and detector noise happen on these passes.\nAction: avoid critical commanding or sensitive collection here during proton events.')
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

export default function MissionGlobe({ m, win: range }: { m: MissionRisk; win?: [number, number] }) {
  const [w0, w1] = range ?? [NaN, NaN]
  const colaRef = useRef(new WeakMap<Cesium.Entity, string>())
  const viewRef = useRef('')
  const homeRef = useRef<Cesium.Cartesian3 | null>(null)
  const [picked, setPicked] = useState<{ mid: string; key: string } | null>(null)
  const pickedKey = picked?.mid === m.id ? picked.key : null
  const midRef = useRef(m.id)
  useEffect(() => { midRef.current = m.id }, [m.id])
  const el = useRef<HTMLDivElement>(null)
  const viewer = useRef<Cesium.Viewer | null>(null)
  const tipsRef = useRef<Tips>(new WeakMap())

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
    enableZoom(v)
    v.screenSpaceEventHandler.setInputAction((e: { endPosition: Cesium.Cartesian2 }) => {
      const ents = v.scene.drillPick(e.endPosition, 6).map((x) => x.id).filter((x): x is Cesium.Entity => x instanceof Cesium.Entity)
      const ent = ents.find((x) => x.billboard || x.point) ?? ents[0]
      const tip = ent ? tipsRef.current.get(ent) : undefined
      v.canvas.style.cursor = tip ? 'help' : ''
      if (!tip) return hideTip()
      const r = v.canvas.getBoundingClientRect()
      showTip(tip, r.left + e.endPosition.x, r.top + e.endPosition.y)
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE)
    v.screenSpaceEventHandler.setInputAction((e: { position: Cesium.Cartesian2 }) => {
      const key = v.scene.drillPick(e.position, 6).map((x) => x.id).filter((x): x is Cesium.Entity => x instanceof Cesium.Entity)
        .map((x) => colaRef.current.get(x)).find(Boolean)
      setPicked((p) => (key && !(p?.key === key && p.mid === midRef.current) ? { mid: midRef.current, key } : null))
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK)
    v.canvas.addEventListener('mouseleave', hideTip)
    viewer.current = v
    return () => { hideTip(); v.destroy(); viewer.current = null }
  }, [])

  useEffect(() => {
    const v = viewer.current
    if (!v) return
    v.entities.removeAll()
    const tips: Tips = new WeakMap()
    const win: [number, number] | undefined = Number.isNaN(w0) ? undefined : [w0, w1]
    tipsRef.current = tips
    const add = (o: Cesium.Entity.ConstructorOptions, tip: string) => { const e = v.entities.add(o); tips.set(e, tip); return e }
    const colas = new WeakMap<Cesium.Entity, string>()
    colaRef.current = colas
    const t = m.track
    let focus: { lon: number; lat: number; alt: number } | null = null
    if (t && 'line1' in t) {
      const path = orbitNow(t.line1, t.line2, win)
      weatherLayer(v, path, m, tips)
      add({ polyline: { positions: toCart(path), width: 2, material: css('#ffffff').withAlpha(0.85) } }, win ? `${m.name}: predicted path from ${fmtTime(new Date(win[0]).toISOString())} to ${fmtTime(new Date(win[1]).toISOString())}\nPropagated with SGP4 from the latest public TLE.` : `${m.name}: next orbit\nPropagated with SGP4 from the latest public TLE.`)
      if (path.length) {
        const p = path[0]
        add({ position: Cesium.Cartesian3.fromDegrees(p.lon, p.lat, p.altKm * 1000), point: { pixelSize: 12, color: Cesium.Color.WHITE, outlineColor: css('#0d1117'), outlineWidth: 2 }, label: label(win ? `${m.name} at window start · ${fmtTime(new Date(win[0]).toISOString())}` : `${m.name} (now)`, true) },
          `${m.name}\n${m.subtitle}\n${win ? 'Predicted position at window start' : 'Position now'}: ${p.lat.toFixed(1)}°, ${p.lon.toFixed(1)}°, ${p.altKm.toFixed(0)} km`)
        focus = { lon: p.lon, lat: p.lat, alt: p.altKm * 1000 }
        if (win) {
          const e = path[path.length - 1]
          add({ position: Cesium.Cartesian3.fromDegrees(e.lon, e.lat, e.altKm * 1000), point: { pixelSize: 9, color: Cesium.Color.TRANSPARENT, outlineColor: Cesium.Color.WHITE, outlineWidth: 2, disableDepthTestDistance: Number.POSITIVE_INFINITY }, label: { ...label(`Window end · ${fmtTime(new Date(win[1]).toISOString())}`, false), pixelOffset: new Cesium.Cartesian2(12, 14), disableDepthTestDistance: Number.POSITIVE_INFINITY } },
            `${m.name}\nPredicted position at window end: ${e.lat.toFixed(1)}°, ${e.lon.toFixed(1)}°, ${e.altKm.toFixed(0)} km`)
        }
      }
      const spots = (m.objects.approaches ?? []).filter((a) => a.lat != null)
      spots.forEach((a, i) => {
        const lvl = a.level ?? 'LOW'
        const key = `${a.other_id}|${a.tca}`
        const sel = key === pickedKey
        const size = (OBJECT_SIZE[lvl] ?? 18) + (i === 0 || sel ? 4 : 0) + (sel ? 6 : 0)
        const d = add({
          position: Cesium.Cartesian3.fromDegrees(a.lon!, a.lat!, a.alt_km! * 1000),
          billboard: { image: diamond(RISK_COLORS[lvl]), width: size, height: size, disableDepthTestDistance: 0, eyeOffset: new Cesium.Cartesian3(0, 0, -50000) },
          label: i < 3 || sel ? label(`Object COLA: ${a.other} · ${a.range_km.toFixed(1)} km · ${fmtTime(a.tca)}`, false, css('#ffb3e0')) : undefined,
        }, [
          `Object COLA (another object, not weather): ${lvl}`,
          `${a.other} (NORAD ${a.other_id})`,
          `Closest approach: ${fmtTime(a.tca)}`,
          `Miss distance: ${a.range_km.toFixed(2)} km at ${a.speed_km_s.toFixed(1)} km/s`,
          `Worst-case collision chance: ${a.max_prob == null ? 'not computed' : a.max_prob > 0 ? `1 in ${Math.round(1 / a.max_prob).toLocaleString()}` : '0'}`,
          `Where: ${a.lat!.toFixed(1)}°, ${a.lon!.toFixed(1)}°, ${a.alt_km!.toFixed(0)} km`,
          m.objects.method ?? '',
          sel ? 'Click again to hide its orbit.' : a.other_line1 ? 'Click to show its orbit over the same window.' : 'Click to select (its orbit is not in the active catalog).',
        ].filter(Boolean).join('\n'))
        colas.set(d, key)
        if (!sel) return
        if (!a.other_line1 || !a.other_line2) {
          add({ position: Cesium.Cartesian3.fromDegrees(a.lon!, a.lat!, a.alt_km! * 1000), label: { ...label(`${a.other}: orbit not available (not in the active catalog, e.g. debris)`, false, css(OBJECT_COLOR)), pixelOffset: new Cesium.Cartesian2(12, 14) } },
            `${a.other} (NORAD ${a.other_id})\nNo element set: CelesTrak's active catalog has only active satellites, not debris or rocket bodies.`)
          return
        }
        const op = orbitNow(a.other_line1, a.other_line2, win)
        const span = win ? `from ${fmtTime(new Date(win[0]).toISOString())} to ${fmtTime(new Date(win[1]).toISOString())}` : 'next orbit'
        add({ polyline: { positions: toCart(op), width: 2, material: new Cesium.PolylineDashMaterialProperty({ color: css(OBJECT_COLOR), dashLength: 12 }) } },
          `${a.other} (NORAD ${a.other_id}): predicted path ${span}\nOffending object for this COLA. Propagated with SGP4 from the latest public TLE.`)
        if (op.length) {
          const o = op[0]
          add({ position: Cesium.Cartesian3.fromDegrees(o.lon, o.lat, o.altKm * 1000), point: { pixelSize: 10, color: css(OBJECT_COLOR), outlineColor: Cesium.Color.WHITE, outlineWidth: 2 }, label: label(`${a.other} ${win ? 'at window start' : '(now)'}`, false, css(OBJECT_COLOR)) },
            `${a.other} (NORAD ${a.other_id})\n${win ? 'Predicted position at window start' : 'Position now'}: ${o.lat.toFixed(1)}°, ${o.lon.toFixed(1)}°, ${o.altKm.toFixed(0)} km`)
        }
      })
      if (spots.length) focus = { lon: spots[0].lon!, lat: spots[0].lat!, alt: spots[0].alt_km! * 1000 }
    } else if (t) {
      const pts = ringThroughPad(t.alt_km, t.inc_deg, t.pad_lat, t.pad_lon)
      weatherLayer(v, pts, m, tips)
      add({ polyline: { positions: toCart(pts), width: 2, material: new Cesium.PolylineDashMaterialProperty({ color: Cesium.Color.WHITE }) } },
        `Illustrative first orbit: ${t.alt_km.toFixed(0)} km, ${t.inc_deg.toFixed(0)}° inclination (assumed; the real trajectory is not published).`)
      const c = pts[45]
      add({
        position: Cesium.Cartesian3.fromDegrees(c.lon, c.lat, c.altKm * 1000),
        billboard: { image: diamond(RISK_COLORS[m.objects.label] ?? '#6e7681'), width: OBJECT_SIZE[m.objects.label] ?? 20, height: OBJECT_SIZE[m.objects.label] ?? 20, disableDepthTestDistance: 0, eyeOffset: new Cesium.Cartesian3(0, 0, -50000) },
        label: label(`Object crowding at ${t.alt_km.toFixed(0)} ± ${t.band_km.toFixed(0)} km${m.objects.count != null ? `: ${m.objects.count.toLocaleString()} satellites` : ''}`, false, css('#ffb3e0')),
      }, `Object crowding (other satellites, not weather): ${m.objects.label}\n${m.objects.summary}`)
      add({
        position: Cesium.Cartesian3.fromDegrees(t.pad_lon, t.pad_lat, 0),
        point: { pixelSize: 11, color: Cesium.Color.WHITE, outlineColor: css('#0d1117'), outlineWidth: 3 },
        label: label(`Launch site: ${t.pad ?? 'pad'}`, true),
      }, `Launch site: ${t.pad ?? 'pad'}\n${m.subtitle}`)
      focus = { lon: t.pad_lon, lat: t.pad_lat, alt: t.alt_km * 1000 }
    }
    const view = `${m.id}|${w0}|${w1}`
    if (focus) homeRef.current = Cesium.Cartesian3.fromDegrees(focus.lon, Math.max(-60, Math.min(60, focus.lat)), Math.max(2.2e7, focus.alt * 3.2))
    if (focus && view !== viewRef.current) v.camera.setView({ destination: homeRef.current! })
    viewRef.current = view
  }, [m, w0, w1, pickedKey])

  const t = m.track
  const nApp = (m.objects.approaches ?? []).filter((a) => a.lat != null).length
  const sel = pickedKey ? (m.objects.approaches ?? []).find((a) => `${a.other_id}|${a.tca}` === pickedKey) : undefined
  return (
    <div className="panel risk-globe">
      <div className="globe" ref={el}>
        <GlobeZoom viewer={viewer} onReset={() => homeRef.current && viewer.current?.camera.flyTo({ destination: homeRef.current, duration: 0.6 })} />
        {t && (
          <div className="globe-key">
            <div className="key-col" data-tip={`Object COLA: other satellites and debris. Always red diamonds; the ring color and size show the level.\n${m.objects.summary}`}>
              <div className="key-head" style={{ color: OBJECT_COLOR }}>Object COLA <span className="risk-badge" style={{ background: RISK_COLORS[m.objects.label] }}>{m.objects.label}</span></div>
              <div><img src={diamond(RISK_COLORS[m.objects.label] ?? '#6e7681').toDataURL()} alt="" />
                {'line1' in t ? `Close approach point (${nApp})` : 'Crowding at target altitude'}</div>
              <div className="muted">Ring color = level</div>
            </div>
            <div className="key-col" data-tip={`Space weather: always a purple, lime or dark green glow along the orbit, never diamonds.\n${m.weather.summary}`}>
              <div className="key-head" style={{ color: WEATHER_COLOR }}>Space weather <span className="risk-badge" style={{ background: RISK_COLORS[m.weather.label] }}>{m.weather.label}</span></div>
              <div><i className="glow" style={{ background: WEATHER_COLOR }} />Whole orbit (wider = worse)</div>
              <div><i className="glow" style={{ background: AURORA }} />Auroral zone{m.weather.kp != null ? ` at Kp ${m.weather.kp.toFixed(1)}` : ''}</div>
              <div><i className="glow" style={{ background: SAA }} />South Atlantic Anomaly</div>
            </div>
          </div>
        )}
      </div>
      <div className="risk-globe-note">
        {!t ? 'No trajectory to show: the target orbit for this mission is not known.'
          : 'line1' in t
            ? <>{range ? 'White line: predicted path from the window start (filled dot) to the window end (ring), from the public TLE.' : 'White line: next orbit from the public TLE.'} Red diamonds are object COLAs: where another catalogued object passes close{nApp === 0 ? ' (none found)' : ''}{sel ? (sel.other_line1 ? `; the red dashed line is the orbit of ${sel.other} over the same window (click its diamond again to hide)` : `; ${sel.other} is not in the active catalog, so its orbit can't be drawn`) : nApp ? '; click one to draw the other object\'s orbit over the same window' : ''}. Purple glow is space weather, which affects the whole orbit; lime and dark green mark where the orbit crosses the auroral zone and the South Atlantic Anomaly. Hover anything for details.</>
            : <>Dashed line: an illustrative first orbit at the assumed altitude and inclination ({t.inc_deg.toFixed(0)}°); the real trajectory is not published. The red diamond is the object crowding check at that altitude; no specific close approach can be predicted before launch. The purple glow is the space weather rating for the first days on orbit. Hover anything for details.</>}
      </div>
    </div>
  )
}
