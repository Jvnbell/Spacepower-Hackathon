import { useEffect, useRef } from 'react'
import * as Cesium from 'cesium'
import 'cesium/Build/Cesium/Widgets/widgets.css'
import { twoline2satrec, propagate, gstime, eciToGeodetic } from 'satellite.js'
import { fmtTime, type MissionRisk } from '../api'
import { RISK_COLORS } from './MissionRisk'

const css = (c: string) => Cesium.Color.fromCssColorString(c)
const label = (text: string, big = false) => ({
  text, font: `${big ? 13 : 12}px sans-serif`, fillColor: Cesium.Color.WHITE, showBackground: true,
  backgroundColor: css('#0d1117dd'), pixelOffset: new Cesium.Cartesian2(12, -12),
  horizontalOrigin: Cesium.HorizontalOrigin.LEFT, disableDepthTestDistance: 0,
})

function orbitNow(line1: string, line2: string): { path: Cesium.Cartesian3[]; pos: Cesium.Cartesian3 | null } {
  const rec = twoline2satrec(line1, line2)
  const now = Date.now()
  const periodMs = ((2 * Math.PI) / rec.no) * 60000
  const path: Cesium.Cartesian3[] = []
  for (let k = 0; k <= 180; k++) {
    const d = new Date(now + (k / 180) * periodMs)
    const pv = propagate(rec, d)
    if (!pv || !pv.position || typeof pv.position === 'boolean') continue
    const g = eciToGeodetic(pv.position, gstime(d))
    path.push(Cesium.Cartesian3.fromRadians(g.longitude, g.latitude, g.height * 1000))
  }
  return { path, pos: path[0] ?? null }
}

function ringThroughPad(altKm: number, incDeg: number, padLat: number, padLon: number): Cesium.Cartesian3[] {
  const inc = Cesium.Math.toRadians(Math.max(incDeg, Math.abs(padLat)))
  const lat0 = Cesium.Math.toRadians(padLat)
  const u0 = Math.asin(Math.max(-1, Math.min(1, Math.sin(lat0) / Math.sin(inc))))
  const node = Cesium.Math.toRadians(padLon) - Math.atan2(Math.cos(inc) * Math.sin(u0), Math.cos(u0))
  const pts: Cesium.Cartesian3[] = []
  for (let k = 0; k <= 180; k++) {
    const u = u0 + (k / 180) * 2 * Math.PI
    pts.push(Cesium.Cartesian3.fromRadians(node + Math.atan2(Math.cos(inc) * Math.sin(u), Math.cos(u)), Math.asin(Math.sin(inc) * Math.sin(u)), altKm * 1000))
  }
  return pts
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
      const { path, pos } = orbitNow(t.line1, t.line2)
      v.entities.add({ polyline: { positions: path, width: 2.5, material: css('#58a6ff').withAlpha(0.9) } })
      if (pos) {
        v.entities.add({ position: pos, point: { pixelSize: 12, color: css('#58a6ff'), outlineColor: Cesium.Color.WHITE, outlineWidth: 2 }, label: label(`${m.name} (now)`, true) })
        const c = Cesium.Cartographic.fromCartesian(pos)
        focus = { lon: Cesium.Math.toDegrees(c.longitude), lat: Cesium.Math.toDegrees(c.latitude), alt: c.height }
      }
      const spots = (m.objects.approaches ?? []).filter((a) => a.lat != null)
      spots.forEach((a, i) => {
        const color = css(RISK_COLORS[a.level ?? 'LOW'])
        v.entities.add({
          position: Cesium.Cartesian3.fromDegrees(a.lon!, a.lat!, a.alt_km! * 1000),
          point: { pixelSize: i === 0 ? 18 : 12, color: color.withAlpha(0.9), outlineColor: Cesium.Color.WHITE, outlineWidth: i === 0 ? 3 : 1 },
          label: i < 3 ? label(`${a.other} · ${a.range_km.toFixed(1)} km · ${fmtTime(a.tca)}`) : undefined,
        })
      })
      if (spots.length) focus = { lon: spots[0].lon!, lat: spots[0].lat!, alt: spots[0].alt_km! * 1000 }
    } else if (t) {
      const color = css(RISK_COLORS[m.objects.label] ?? '#6e7681')
      const pts = ringThroughPad(t.alt_km, t.inc_deg, t.pad_lat, t.pad_lon)
      v.entities.add({ polyline: { positions: pts, width: 10, material: color.withAlpha(0.35) } })
      v.entities.add({ polyline: { positions: pts, width: 2, material: new Cesium.PolylineDashMaterialProperty({ color: Cesium.Color.WHITE }) } })
      v.entities.add({
        position: pts[12],
        point: { pixelSize: 16, color: color.withAlpha(0.9), outlineColor: Cesium.Color.WHITE, outlineWidth: 2 },
        label: label(`Crowding checked at ${t.alt_km.toFixed(0)} ± ${t.band_km.toFixed(0)} km${m.objects.count != null ? `: ${m.objects.count.toLocaleString()} satellites` : ''}`),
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
  return (
    <div className="panel risk-globe">
      <div className="globe" ref={el} />
      <div className="risk-globe-note">
        {!t ? 'No trajectory to show: the target orbit for this mission is not known.'
          : 'line1' in t
            ? <>Blue line: next orbit from the public TLE. Dots: where each predicted close approach happens, colored by its level{(m.objects.approaches ?? []).length === 0 ? ' (none found)' : ''}. Space weather acts along the whole orbit and has no single hotspot.</>
            : <>Dashed line: an illustrative first orbit at the assumed altitude and inclination ({t.inc_deg.toFixed(0)}°); the real trajectory is not published. Shaded band: the altitude where crowding is checked. No specific intersect point exists before launch.</>}
      </div>
    </div>
  )
}
