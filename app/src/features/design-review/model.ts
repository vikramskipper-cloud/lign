import type { AnnotationRow, PointPosition } from '@/features/annotations/queries'
export type MarkTool =
  'point' | 'region' | 'pen' | 'arrow' | 'ellipse' | 'highlight'
export type Rotation = 0 | 90 | 180 | 270
export interface MarkPosition {
  x: number
  y: number
  w?: number
  h?: number
  tool?: MarkTool
  points?: PointPosition[]
  color?: string
  strokeWidth?: number
}
export interface ReviewContext {
  workspaceId: string
  projectId: string
  versionId: string
  versionFileId: string
  workspaceHref: string
  mode: MarkTool | null
  onModeChange: (mode: MarkTool | null) => void
  canAnnotate: boolean
  canExportInternal?: boolean
  interactive?: boolean
  focusedAnnotationId?: string
}
// Review marks use real hex values for the PDF exporter and stored geometry.
export const DEFAULT_MARK_COLOR = '#6659ED'
export const COLORS = [DEFAULT_MARK_COLOR, '#B42318', '#94570A', '#2C6B43', '#1C1C1E']
export function rotatePoint(p: PointPosition, rotation: number): PointPosition {
  switch (rotation) {
    case 90:
      return { x: 1 - p.y, y: p.x }
    case 180:
      return { x: 1 - p.x, y: 1 - p.y }
    case 270:
      return { x: p.y, y: 1 - p.x }
    default:
      return p
  }
}
export function unrotatePoint(p: PointPosition, rotation: number) {
  return rotatePoint(p, (360 - rotation) % 360)
}
export function markBounds(points: PointPosition[]) {
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y)
  return {
    x: Math.min(...xs),
    y: Math.min(...ys),
    w: Math.max(...xs) - Math.min(...xs),
    h: Math.max(...ys) - Math.min(...ys),
  }
}
export function rotatedBounds(p: MarkPosition, rotation: number) {
  return markBounds(
    [
      { x: p.x, y: p.y },
      { x: p.x + (p.w ?? 0), y: p.y + (p.h ?? 0) },
    ].map((a) => rotatePoint(a, rotation)),
  )
}
export function clamp(n: number, min = 0, max = 1) {
  return Math.max(min, Math.min(max, n))
}
export function describeMark(kind: string, page: number | null) {
  return `${kind.includes('region') ? 'Markup' : 'Pin'}${page ? ` · page ${page}` : ''}`
}
/** Legacy annotation JSON predates geometry validation; never trust it in SVG. */
export function isRenderablePosition(
  value: unknown,
  region: boolean,
): value is MarkPosition {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const p = value as Record<string, unknown>,
    unit = (n: unknown): n is number =>
      typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1
  if (!unit(p.x) || !unit(p.y)) return false
  if (
    p.tool !== undefined &&
    !(
      region ? ['region', 'pen', 'arrow', 'ellipse', 'highlight'] : ['point']
    ).includes(String(p.tool))
  )
    return false
  if (!region) return true
  if (!unit(p.w) || !unit(p.h) || p.x + p.w > 1.000001 || p.y + p.h > 1.000001)
    return false
  if (
    p.points !== undefined &&
    (!Array.isArray(p.points) ||
      p.points.length < 2 ||
      p.points.length > 3002 ||
      !p.points.every(
        (a) => a && typeof a === 'object' && unit(a.x) && unit(a.y),
      ))
  )
    return false
  return true
}
export function markColour(p: MarkPosition) {
  return /^#[a-f0-9]{6}$/i.test(p.color ?? '') ? p.color! : DEFAULT_MARK_COLOR
}


export function isOpenDrawingMark(mark: AnnotationRow, threads: readonly { resolved_at: string | null }[]) {
  return mark.status === 'active' && !mark.resolved_at && (threads.length === 0 || threads.some((thread) => !thread.resolved_at))
}
