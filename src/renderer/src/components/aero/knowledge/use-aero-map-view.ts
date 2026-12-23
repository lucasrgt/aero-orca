import { useCallback, useEffect, useRef, useState } from 'react'
import type { AeroMapPoint } from './aero-knowledge-map-layout'

const MARGIN = 36
const MAX_ZOOM = 8
const DRAG_STARTS_PX = 4

/** Pan and zoom over a map that first fits its box. Sizes on screen stay constant, only distances scale. */
export function useAeroMapView(points: ReadonlyMap<string, AeroMapPoint>) {
  const [box, setBox] = useState<HTMLDivElement | null>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null)

  const zoomBy = useCallback((factor: number) => {
    setZoom((current) => Math.min(MAX_ZOOM, Math.max(1, current * factor)))
  }, [])

  useEffect(() => {
    if (!box) {
      return
    }
    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height })
    })
    observer.observe(box)
    // React's own wheel listener is passive and could not keep the panel from scrolling.
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault()
      zoomBy(Math.exp(-event.deltaY / 400))
    }
    box.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      observer.disconnect()
      box.removeEventListener('wheel', onWheel)
    }
  }, [box, zoomBy])

  const xs = [...points.values()].map(({ x }) => x)
  const ys = [...points.values()].map(({ y }) => y)
  const [left, right] = [Math.min(...xs), Math.max(...xs)]
  const [top, bottom] = [Math.min(...ys), Math.max(...ys)]
  // Each axis fits on its own: the panel is narrow and tall, and distances here carry no measure.
  const scaleX = (Math.max(1, size.width - MARGIN * 2) / Math.max(1, right - left)) * zoom
  const scaleY = (Math.max(1, size.height - MARGIN * 2) / Math.max(1, bottom - top)) * zoom
  const place = ({ x, y }: AeroMapPoint): AeroMapPoint => ({
    x: size.width / 2 + (x - (left + right) / 2) * scaleX + pan.x * zoom,
    y: size.height / 2 + (y - (top + bottom) / 2) * scaleY + pan.y * zoom
  })

  return {
    attach: setBox,
    ready: size.width > 0 && size.height > 0,
    size,

    place,
    zoomBy,
    reset: () => {
      setZoom(1)
      setPan({ x: 0, y: 0 })
    },
    /** Brings a star that zooming pushed out of the box back to its middle. */
    reveal: ({ x, y }: AeroMapPoint) => {
      if (x < 0 || y < 0 || x > size.width || y > size.height) {
        setPan((current) => ({
          x: current.x + (size.width / 2 - x) / zoom,
          y: current.y + (size.height / 2 - y) / zoom
        }))
      }
    },
    /** True right after a drag, whose release is not a click on the star under it. */
    dragged: () => drag.current?.moved === true,
    handlers: {
      onPointerDown: (event: React.PointerEvent) => {
        if (event.button === 0) {
          drag.current = { x: event.clientX, y: event.clientY, moved: false }
        }
      },
      onPointerMove: (event: React.PointerEvent) => {
        if (event.buttons !== 1) {
          drag.current = null
        }
        const from = drag.current
        if (!from) {
          return
        }
        const dx = event.clientX - from.x
        const dy = event.clientY - from.y
        if (from.moved || Math.hypot(dx, dy) > DRAG_STARTS_PX) {
          drag.current = { x: event.clientX, y: event.clientY, moved: true }
          setPan((current) => ({ x: current.x + dx / zoom, y: current.y + dy / zoom }))
        }
      }
    }
  }
}
