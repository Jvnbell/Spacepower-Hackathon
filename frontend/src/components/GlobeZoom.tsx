import * as Cesium from 'cesium'

const MIN_ZOOM_M = 200_000
const MAX_ZOOM_M = 150_000_000

// Wheel, right-drag and pinch zoom by default; trackpad pinch arrives as Ctrl+wheel, which Cesium otherwise ignores.
export function enableZoom(v: Cesium.Viewer) {
  const c = v.scene.screenSpaceCameraController
  c.minimumZoomDistance = MIN_ZOOM_M
  c.maximumZoomDistance = MAX_ZOOM_M
  c.zoomEventTypes = [
    Cesium.CameraEventType.RIGHT_DRAG, Cesium.CameraEventType.WHEEL, Cesium.CameraEventType.PINCH,
    { eventType: Cesium.CameraEventType.WHEEL, modifier: Cesium.KeyboardEventModifier.CTRL },
    { eventType: Cesium.CameraEventType.PINCH, modifier: Cesium.KeyboardEventModifier.CTRL },
  ]
}

function zoom(v: Cesium.Viewer | null, factor: number) {
  if (!v) return
  const h = v.camera.positionCartographic.height
  const target = Math.max(MIN_ZOOM_M, Math.min(MAX_ZOOM_M, h * factor))
  if (target > h) v.camera.zoomOut(target - h)
  else v.camera.zoomIn(h - target)
}

export default function GlobeZoom({ viewer, onReset }: { viewer: React.RefObject<Cesium.Viewer | null>; onReset: () => void }) {
  return (
    <div className="globe-zoom">
      <button onClick={() => zoom(viewer.current, 0.6)} data-tip="Zoom in (or scroll / pinch on the globe)" aria-label="Zoom in">+</button>
      <button onClick={() => zoom(viewer.current, 1.6)} data-tip="Zoom out (or scroll / pinch on the globe)" aria-label="Zoom out">−</button>
      <button onClick={onReset} data-tip="Reset the view" aria-label="Reset view">⟲</button>
    </div>
  )
}
