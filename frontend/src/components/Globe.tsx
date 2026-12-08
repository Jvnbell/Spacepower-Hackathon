import { useEffect, useRef } from 'react'
import * as Cesium from 'cesium'
import 'cesium/Build/Cesium/Widgets/widgets.css'
import { twoline2satrec, propagate, gstime, eciToGeodetic, type SatRec } from 'satellite.js'
import { LEVELS, sevColor, type AssetState, type CatalogAsset, type DeploymentAsset } from '../api'
import { hideTip, showTip } from '../tooltip'
import GlobeZoom, { enableZoom } from './GlobeZoom'

const HOME = Cesium.Cartesian3.fromDegrees(-75, 15, 5.2e7)

type Props = {
  catalog: CatalogAsset[]
  states: AssetState[]
  deployment: DeploymentAsset | null
  selected: number | null
  onSelect: (id: number | null) => void
}

function toCartesian(rec: SatRec, date: Date): Cesium.Cartesian3 | null {
  const pv = propagate(rec, date)
  if (!pv || !pv.position || typeof pv.position === 'boolean') return null
  const g = eciToGeodetic(pv.position, gstime(date))
  return Cesium.Cartesian3.fromRadians(g.longitude, g.latitude, g.height * 1000)
}

function ring(altKm: number, incDeg: number): Cesium.Cartesian3[] {
  const inc = Cesium.Math.toRadians(incDeg)
  const pts: Cesium.Cartesian3[] = []
  for (let k = 0; k <= 120; k++) {
    const u = (k / 120) * 2 * Math.PI
    const lat = Math.asin(Math.sin(inc) * Math.sin(u))
    const lon = Math.atan2(Math.cos(inc) * Math.sin(u), Math.cos(u)) - 1.2
    pts.push(Cesium.Cartesian3.fromRadians(lon, lat, altKm * 1000))
  }
  return pts
}

export default function Globe({ catalog, states, deployment, selected, onSelect }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const viewer = useRef<Cesium.Viewer | null>(null)
  const onSelectRef = useRef(onSelect)
  const tipsRef = useRef(new Map<string, string>())
  useEffect(() => { onSelectRef.current = onSelect }, [onSelect])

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
    v.camera.setView({ destination: HOME })
    v.screenSpaceEventHandler.setInputAction((e: { position: Cesium.Cartesian2 }) => {
      const picked = v.scene.pick(e.position)
      const id = picked?.id?.id as string | undefined
      onSelectRef.current(id?.startsWith('sat-') ? Number(id.slice(4)) : null)
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK)
    v.screenSpaceEventHandler.setInputAction((e: { endPosition: Cesium.Cartesian2 }) => {
      const id = v.scene.pick(e.endPosition)?.id?.id as string | undefined
      const tip = id ? tipsRef.current.get(id) : undefined
      v.canvas.style.cursor = tip ? 'pointer' : ''
      if (!tip) return hideTip()
      const r = v.canvas.getBoundingClientRect()
      showTip(tip, r.left + e.endPosition.x, r.top + e.endPosition.y)
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE)
    v.canvas.addEventListener('mouseleave', hideTip)
    viewer.current = v
    return () => { hideTip(); v.destroy(); viewer.current = null }
  }, [])

  useEffect(() => {
    const v = viewer.current
    if (!v) return
    v.entities.removeAll()
    tipsRef.current.clear()
    const sev = new Map(states.map((s) => [s.norad_id, s.severity]))
    const now = new Date()
    for (const a of catalog) {
      const rec = twoline2satrec(a.line1, a.line2)
      const pos = toCartesian(rec, now)
      if (!pos) continue
      const s = sev.get(a.norad_id) ?? 0
      const color = Cesium.Color.fromCssColorString(sevColor(s))
      const isSel = selected === a.norad_id
      const periodMin = (2 * Math.PI) / rec.no
      const path: Cesium.Cartesian3[] = []
      for (let k = 0; k <= 90; k++) {
        const p = toCartesian(rec, new Date(now.getTime() + (k / 90) * periodMin * 60000))
        if (p) path.push(p)
      }
      tipsRef.current.set(`sat-${a.norad_id}`, `${a.name} (NORAD ${a.norad_id})\nSpace weather risk: ${LEVELS[s]}\nClick to select; the line is its next orbit.`)
      v.entities.add({
        id: `sat-${a.norad_id}`,
        position: pos,
        point: { pixelSize: isSel ? 14 : 9, color, outlineColor: Cesium.Color.WHITE, outlineWidth: isSel ? 2 : 1 },
        label: (s >= 2 || isSel) ? {
          text: a.name, font: '12px sans-serif', fillColor: Cesium.Color.WHITE, showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString('#0d1117cc'), pixelOffset: new Cesium.Cartesian2(10, -10),
          horizontalOrigin: Cesium.HorizontalOrigin.LEFT,
        } : undefined,
        polyline: { positions: path, width: isSel ? 2.5 : 1, material: color.withAlpha(isSel ? 0.9 : 0.35) },
      })
    }
    if (deployment) {
      const s = sev.get(deployment.norad_id) ?? 0
      const color = Cesium.Color.fromCssColorString(sevColor(s))
      const pts = ring(deployment.alt_km, deployment.inc_deg)
      tipsRef.current.set(`sat-${deployment.norad_id}`, `${deployment.name}: deployment orbit ${deployment.alt_km} km, ${deployment.inc_deg}°\nDrag risk now: ${LEVELS[s]}\nIllustrative ring at the reported altitude and inclination.`)
      v.entities.add({
        id: `sat-${deployment.norad_id}`,
        position: pts[10],
        point: { pixelSize: 14, color, outlineColor: Cesium.Color.WHITE, outlineWidth: 2 },
        label: {
          text: deployment.name, font: '13px sans-serif', fillColor: Cesium.Color.WHITE, showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString('#0d1117cc'), pixelOffset: new Cesium.Cartesian2(12, -12),
          horizontalOrigin: Cesium.HorizontalOrigin.LEFT,
        },
        polyline: { positions: pts, width: 3, material: color.withAlpha(0.9) },
      })
    }
  }, [catalog, states, deployment, selected])

  return <div ref={el} className="globe"><GlobeZoom viewer={viewer} onReset={() => viewer.current?.camera.flyTo({ destination: HOME, duration: 0.6 })} /></div>
}
