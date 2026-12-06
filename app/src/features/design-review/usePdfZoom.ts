import { useLayoutEffect, useRef, type RefObject } from 'react'
import type { Zoom } from './ReviewToolbar'

type Point = { x: number; y: number }
type Anchor = {
  sheet: HTMLElement
  fraction: Point
  offset: Point
  scale: number
}
type ZoomRequest = { anchor: Anchor; point: Point; zoom: Zoom }

function centerOf(scroller: HTMLElement): Point {
  const rect = scroller.getBoundingClientRect()
  return {
    x: rect.left + scroller.clientWidth / 2,
    y: rect.top + scroller.clientHeight / 2,
  }
}

function capture(scroller: HTMLElement, point: Point): Anchor | null {
  const underPoint = document
    .elementFromPoint(point.x, point.y)
    ?.closest<HTMLElement>('[data-pdf-scale]')
  let sheet = underPoint && scroller.contains(underPoint) ? underPoint : null
  if (!sheet) {
    let nearest = Infinity
    for (const candidate of scroller.querySelectorAll<HTMLElement>(
      '[data-pdf-scale]',
    )) {
      const rect = candidate.getBoundingClientRect()
      const gap = Math.max(0, rect.top - point.y, point.y - rect.bottom)
      if (gap < nearest) {
        nearest = gap
        sheet = candidate
      }
      if (rect.bottom >= point.y) break
    }
  }
  if (!sheet) return null
  const rect = sheet.getBoundingClientRect()
  if (!rect.width || !rect.height) return null
  const x = Math.max(rect.left, Math.min(rect.right, point.x))
  const y = Math.max(rect.top, Math.min(rect.bottom, point.y))
  return {
    sheet,
    fraction: {
      x: (x - rect.left) / rect.width,
      y: (y - rect.top) / rect.height,
    },
    offset: { x: x - point.x, y: y - point.y },
    scale: Number(sheet.dataset.pdfScale),
  }
}

function restore(scroller: HTMLElement, { anchor, point }: ZoomRequest) {
  if (!scroller.contains(anchor.sheet)) return false
  const rect = anchor.sheet.getBoundingClientRect()
  scroller.scrollBy({
    left:
      rect.left + anchor.fraction.x * rect.width - point.x - anchor.offset.x,
    top: rect.top + anchor.fraction.y * rect.height - point.y - anchor.offset.y,
    behavior: 'instant',
  })
  return true
}

function scaleBy(anchor: Anchor, ratio: number) {
  const minimum = Math.min(0.5, anchor.scale)
  return Math.min(
    4,
    Math.max(minimum, Math.round(anchor.scale * ratio * 100) / 100),
  )
}

export function usePdfZoom(
  scroll: RefObject<HTMLDivElement | null>,
  zoom: Zoom,
  setZoom: (value: Zoom) => void,
) {
  const pending = useRef<ZoomRequest | null>(null)
  const applied = useRef(false)

  useLayoutEffect(() => {
    const request = pending.current
    pending.current = null
    applied.current = Boolean(
      scroll.current && request && restore(scroll.current, request),
    )
    if (scroll.current) delete scroll.current.dataset.reviewZooming
  }, [scroll, zoom])

  function apply(request: ZoomRequest) {
    const scroller = scroll.current
    if (request.zoom === zoom) {
      if (pending.current) setZoom(zoom)
      pending.current = null
      if (scroller) {
        restore(scroller, request)
        delete scroller.dataset.reviewZooming
      }
      return
    }
    if (scroller) scroller.dataset.reviewZooming = 'true'
    pending.current = request
    setZoom(request.zoom)
  }

  function select(value: Zoom) {
    if (value === zoom) return
    const scroller = scroll.current
    if (scroller) {
      const point = centerOf(scroller)
      const anchor = capture(scroller, point)
      if (anchor) {
        apply({ anchor, point, zoom: value })
        return
      }
    }
    setZoom(value)
  }

  return { select, applied, apply }
}

type TouchPoint = Point & { start: Point }
type Pinch = { first: number; second: number; distance: number; anchor: Anchor }

function position(event: MouseEvent): Point {
  return { x: event.clientX, y: event.clientY }
}

function midpoint(first: Point, second: Point): Point {
  return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 }
}

function distance(first: Point, second: Point) {
  return Math.hypot(first.x - second.x, first.y - second.y)
}

export function usePdfGestures(
  scroll: RefObject<HTMLDivElement | null>,
  enabled: boolean,
  marking: boolean,
  apply: (request: ZoomRequest) => void,
) {
  const controls = useRef({ marking, apply })
  controls.current = { marking, apply }

  useLayoutEffect(() => {
    const element = scroll.current
    if (!enabled || !element) return
    const scroller = element
    const touches = new Map<number, TouchPoint>()
    let pinch: Pinch | null = null
    let touchNavigation = false
    let frame = 0
    let queued: ZoomRequest | undefined
    let trackpad: {
      anchor: Anchor
      point: Point
      ratio: number
      time: number
    } | null = null
    let safari: { anchor: Anchor; point: Point } | null = null

    function queue(request: ZoomRequest) {
      queued = request
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0
          if (queued) controls.current.apply(queued)
        })
      }
    }

    function down(event: PointerEvent) {
      if (event.pointerType !== 'touch') return
      const point = position(event)
      touches.set(event.pointerId, { ...point, start: point })
      if (touches.size < 2) return

      event.preventDefault()
      event.stopPropagation()
      scroller.setPointerCapture(event.pointerId)
      touchNavigation = true
      if (pinch) return
      const [first, second] = Array.from(touches.keys())
      const a = touches.get(first)!
      const b = touches.get(second)!
      const anchor = capture(scroller, midpoint(a, b))
      scroller.setPointerCapture(first)
      if (anchor) {
        pinch = { first, second, anchor, distance: Math.max(1, distance(a, b)) }
      }
    }

    function move(event: PointerEvent) {
      const previous = touches.get(event.pointerId)
      if (!previous) return
      const point = position(event)
      touches.set(event.pointerId, { ...point, start: previous.start })

      if (pinch) {
        const a = touches.get(pinch.first)
        const b = touches.get(pinch.second)
        if (a && b) {
          const ratio = distance(a, b) / pinch.distance
          queue({
            anchor: pinch.anchor,
            point: midpoint(a, b),
            zoom: scaleBy(pinch.anchor, ratio),
          })
        }
      } else if (touches.size === 1 && !controls.current.marking) {
        if (!touchNavigation && distance(previous.start, point) < 6) return
        touchNavigation = true
        scroller.setPointerCapture(event.pointerId)
        scroller.scrollBy({
          left: previous.x - point.x,
          top: previous.y - point.y,
          behavior: 'instant',
        })
      }
    }

    function end(event: PointerEvent) {
      if (!touches.delete(event.pointerId)) return
      if (pinch && [pinch.first, pinch.second].includes(event.pointerId))
        pinch = null
      if (touchNavigation && event.type === 'pointerup') event.preventDefault()
      if (!touches.size) touchNavigation = false
    }

    function wheel(event: WheelEvent) {
      if (!event.ctrlKey || !event.deltaY) return
      event.preventDefault()
      if (safari) return
      const point = position(event)
      if (
        !trackpad ||
        event.timeStamp - trackpad.time > 150 ||
        distance(trackpad.point, point) > 8
      ) {
        const anchor = capture(scroller, point)
        if (!anchor) return
        trackpad = { anchor, point, time: event.timeStamp, ratio: 1 }
      }
      const unit =
        event.deltaMode === 1
          ? 16
          : event.deltaMode === 2
            ? scroller.clientHeight
            : 1
      const { anchor } = trackpad
      trackpad.time = event.timeStamp
      trackpad.ratio *= Math.exp(-event.deltaY * unit * 0.008)
      const zoom = scaleBy(anchor, trackpad.ratio)
      trackpad.ratio = zoom / anchor.scale
      queue({ anchor, point: trackpad.point, zoom })
    }

    function gestureStart(event: Event) {
      event.preventDefault()
      // Safari may also emit native gesture events during a direct touch pinch.
      if (touches.size) return
      const cursor = position(event as MouseEvent)
      const view = scroller.getBoundingClientRect()
      const point =
        cursor.x >= view.left &&
        cursor.x <= view.right &&
        cursor.y >= view.top &&
        cursor.y <= view.bottom
          ? cursor
          : centerOf(scroller)
      const anchor = capture(scroller, point)
      safari = anchor ? { point, anchor } : null
    }

    function gestureChange(event: Event) {
      event.preventDefault()
      if (!safari || touches.size) return
      const scale = (event as Event & { scale?: number }).scale
      if (scale && Number.isFinite(scale)) {
        queue({ ...safari, zoom: scaleBy(safari.anchor, scale) })
      }
    }

    function gestureEnd() {
      safari = null
      trackpad = null
    }

    scroller.addEventListener('pointerdown', down, true)
    scroller.addEventListener('pointermove', move, true)
    scroller.addEventListener('pointerup', end, true)
    scroller.addEventListener('pointercancel', end, true)
    scroller.addEventListener('wheel', wheel, { passive: false })
    scroller.addEventListener('gesturestart', gestureStart, { passive: false })
    scroller.addEventListener('gesturechange', gestureChange, {
      passive: false,
    })
    scroller.addEventListener('gestureend', gestureEnd)
    return () => {
      cancelAnimationFrame(frame)
      scroller.removeEventListener('pointerdown', down, true)
      scroller.removeEventListener('pointermove', move, true)
      scroller.removeEventListener('pointerup', end, true)
      scroller.removeEventListener('pointercancel', end, true)
      scroller.removeEventListener('wheel', wheel)
      scroller.removeEventListener('gesturestart', gestureStart)
      scroller.removeEventListener('gesturechange', gestureChange)
      scroller.removeEventListener('gestureend', gestureEnd)
    }
  }, [enabled, scroll])
}
