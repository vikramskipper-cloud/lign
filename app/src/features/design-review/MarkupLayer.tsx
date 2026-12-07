import { focusDesignFeedback } from '@/features/design-workspace/panelRoute'
import {
  useContext,
  useEffect,
  useRef,
  useState,
  useId,
  type PointerEvent,
} from 'react'
import { useSearchParams } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { DesignAudience } from '@/features/version-access/queries'
import { useAnnotationsForVersion } from '@/features/annotations/queries'
import { useAnnotationNumbering } from '@/features/annotations/numbering'
import {
  invalidateAnnotationsForVersion,
  invalidateCommentsForVersion,
} from '@/features/shared/invalidate'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogBody,
  DialogFooter,
  DialogHeader,
} from '@/ui/dialog'
import { humanizeError } from '@/features/shared/errors'
import {
  isRenderablePosition,
  isOpenDrawingMark,
  markColour,
  rotatePoint,
  unrotatePoint,
  markBounds,
  rotatedBounds,
  clamp,
  type MarkPosition,
  type ReviewContext,
} from './model'
import { scrollWithin } from './scrollWithin'
import { useCommentsForVersion } from '@/features/comments/queries'
import type {
  PointPosition,
  AnnotationRow,
} from '@/features/annotations/queries'
export function MarkupLayer({
  review,
  page = null,
  rotation,
  color,
  strokeWidth,
}: {
  review: ReviewContext
  page?: number | null
  rotation: number
  color: string
  strokeWidth: number
}) {
  const query = useAnnotationsForVersion(review.versionId),
    numbering = useAnnotationNumbering(review.versionId),
    [params, setParams] = useSearchParams(),
    qc = useQueryClient(),
    audience = useContext(DesignAudience),
    ref = useRef<HTMLDivElement>(null),
    path = useRef<PointPosition[] | null>(null),
    activePointer = useRef<number | null>(null),
    [drawing, setDrawing] = useState<PointPosition[] | null>(null),
    [draft, setDraft] = useState<MarkPosition | null>(null),
    [note, setNote] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    unique = useId().replace(/:/g, '')
  const comments = useCommentsForVersion(
    review.versionId,
    (query.data ?? []).map((a) => a.id),
  )
  const resolvedMark = (a: AnnotationRow) => {
    const roots = (comments.data ?? []).filter(
      (c) => c.target_annotation_id === a.id && !c.parent_comment_id,
    )
    return !isOpenDrawingMark(a, roots)
  }
  const mode = review.canAnnotate ? review.mode : null,
    focus =
      review.interactive === false
        ? review.focusedAnnotationId
        : params.get('annotation')
  const marks = (query.data ?? []).filter(
    (a) =>
      a.version_file_id === review.versionFileId &&
      isRenderablePosition(a.position, a.anchor_kind.endsWith('region')) &&
      (page === null
        ? !a.anchor_kind.startsWith('page_') &&
          ['point', 'region'].includes(a.anchor_kind)
        : a.page_number === page && a.anchor_kind.startsWith('page_')) &&
      (!resolvedMark(a) || a.id === focus),
  )
  useEffect(() => {
    path.current = null
    activePointer.current = null
    setDrawing(null)
  }, [mode, rotation])
  useEffect(() => {
    if (focus) revealMark(ref.current, focus)
  }, [focus, rotation])
  useEffect(() => {
    const focus = (event: Event) =>
      revealMark(ref.current, (event as CustomEvent<string>).detail)
    window.addEventListener('lign:focus-design-mark', focus)
    return () => window.removeEventListener('lign:focus-design-mark', focus)
  }, [])
  const pointer = (e: PointerEvent) => {
    const r = ref.current!.getBoundingClientRect()
    return unrotatePoint(
      {
        x: clamp((e.clientX - r.left) / r.width),
        y: clamp((e.clientY - r.top) / r.height),
      },
      rotation,
    )
  }
  const finish = (e: PointerEvent<HTMLDivElement>) => {
    if (
      !mode ||
      !path.current ||
      e.pointerId !== activePointer.current ||
      draft ||
      busy
    )
      return
    const points = [...path.current, pointer(e)]
    path.current = null
    activePointer.current = null
    setDrawing(null)
    if (
      mode !== 'point' &&
      points.length > 1 &&
      Math.hypot(
        points.at(-1)!.x - points[0].x,
        points.at(-1)!.y - points[0].y,
      ) < 0.003 &&
      mode !== 'pen'
    )
      return
    const used = mode === 'pen' ? points : [points[0], points.at(-1)!],
      bounds = markBounds(used)
    if (mode !== 'point' && bounds.w + bounds.h < 0.003) return
    if (
      ['region', 'ellipse', 'highlight'].includes(mode) &&
      Math.min(bounds.w, bounds.h) < 0.002
    )
      return
    setDraft(
      mode === 'point'
        ? { ...points[0], tool: 'point', color, strokeWidth }
        : { ...bounds, tool: mode, points: used, color, strokeWidth },
    )
    setNote('')
    setError('')
  }
  function cancelStroke(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerId !== activePointer.current) return
    path.current = null
    activePointer.current = null
    setDrawing(null)
  }
  const save = async () => {
    if (!draft || busy || !note.trim()) return
    setBusy(true)
    setError('')
    try {
      const r = await supabase.rpc('create_design_markup', {
        p_version_file_id: review.versionFileId,
        p_page_number: page,
        p_position: draft,
        p_note: note.trim(),
        p_audience: audience,
      })
      if (r.error) throw r.error
      invalidateAnnotationsForVersion(qc, review.versionId)
      invalidateCommentsForVersion(qc, review.versionId)
      setDraft(null)
      review.onModeChange(null)
      setParams(
        (prev) => {
          const p = focusDesignFeedback(prev)
          p.delete('comment')
          p.set('annotation', r.data as string)
          p.delete('comment')
          return p
        },
        { replace: true },
      )
    } catch (e) {
      setError(humanizeError(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div
      ref={ref}
      className={'review-markup-layer' + (mode ? ' is-drawing' : '')}
      style={{
        pointerEvents: mode && !draft && !busy ? 'auto' : 'none',
        touchAction: mode ? 'none' : 'auto',
      }}
      onPointerDown={(e) => {
        if (
          !mode ||
          draft ||
          busy ||
          e.button !== 0 ||
          !e.isPrimary ||
          path.current
        )
          return
        activePointer.current = e.pointerId
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        path.current = [pointer(e)]
        setDrawing(path.current)
      }}
      onPointerMove={(e) => {
        if (!path.current || !mode || e.pointerId !== activePointer.current)
          return
        const p = pointer(e)
        if (mode === 'pen') {
          if (path.current.length >= 2000)
            path.current = path.current.filter((_, i) => i % 2 === 0)
          path.current = [...path.current, p]
        } else path.current = [path.current[0], p]
        setDrawing([...path.current])
      }}
      onPointerUp={finish}
      onPointerCancel={cancelStroke}
      onLostPointerCapture={cancelStroke}
    >
      {marks.map((a) => {
        const p = a.position as MarkPosition,
          b = a.anchor_kind.endsWith('region')
            ? rotatedBounds(p, rotation)
            : { ...rotatePoint(p, rotation), w: 0, h: 0 },
          n = numbering.numberFor(a.id),
          resolved = resolvedMark(a)
        return (
          <div key={a.id}>
            {a.anchor_kind.endsWith('region') && (
              <MarkShape position={p} rotation={rotation} id={unique + a.id} />
            )}
            <button
              type="button"
              data-mark-id={a.id}
              className={
                'review-mark-number' +
                (a.anchor_kind.endsWith('point') ? ' is-pin' : '') +
                (focus === a.id ? ' is-focused' : '') +
                (resolved ? ' is-resolved' : '')
              }
              aria-label={`${p.tool && p.tool !== 'point' ? 'Markup' : 'Pin'} #${n ?? '?'}${page ? `, page ${page}` : ''} — ${resolved ? 'resolved' : 'open'}`}
              style={{
                left: `${b.x * 100}%`,
                top: `${b.y * 100}%`,
                backgroundColor: resolved
                  ? 'var(--success)'
                  : a.anchor_kind.endsWith('point')
                    ? 'var(--violet)'
                    : markColour(p),
                pointerEvents:
                  review.interactive === false || mode ? 'none' : 'auto',
              }}
              disabled={review.interactive === false}
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
              onClick={() =>
                setParams(
                  (prev) => {
                    const q = focusDesignFeedback(prev)
                    q.delete('comment')
                    q.set('annotation', a.id)
                    return q
                  },
                  { replace: true },
                )
              }
            >
              {n ?? '?'}
            </button>
          </div>
        )
      })}
      {drawing && drawing.length > 1 && mode !== 'point' && (
        <MarkShape
          position={{
            ...markBounds(drawing),
            tool: mode ?? 'region',
            points: mode === 'pen' ? drawing : [drawing[0], drawing.at(-1)!],
            color,
            strokeWidth,
          }}
          rotation={rotation}
          id={unique + 'draft'}
        />
      )}
      <Dialog
        open={!!draft}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setDraft(null)
            setDrawing(null)
            review.onModeChange(null)
          }
        }}
      >
        <DialogContent
          size="md"
          portalContainer={document.fullscreenElement as HTMLElement | null}
          className="lign-warm review-note-dialog"
        >
          <DialogHeader>
            <DialogTitle>Add a review note</DialogTitle>
            <DialogDescription>
              {page ? `Page ${page} · ` : ''}
              {audience === 'shared'
                ? 'Visible to people this version is shared with.'
                : 'Internal team discussion.'}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <label htmlFor={'mark-note-' + unique}>Note</label>
            <textarea
              id={'mark-note-' + unique}
              autoFocus
              maxLength={10000}
              value={note}
              disabled={busy}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault()
                  void save()
                }
              }}
            />
            {error && <p role="alert">{error}</p>}
          </DialogBody>
          <DialogFooter>
            <button
              disabled={busy}
              onClick={() => {
                setDraft(null)
                setNote('')
              }}
            >
              Undo mark
            </button>
            <button
              data-modal-cancel
              disabled={busy}
              onClick={() => {
                setDraft(null)
                review.onModeChange(null)
              }}
            >
              Cancel
            </button>
            <button
              data-modal-primary
              className="review-primary"
              disabled={busy || !note.trim()}
              onClick={() => void save()}
            >
              {busy ? 'Saving…' : 'Save note'}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
function MarkShape({
  position: p,
  rotation,
  id,
}: {
  position: MarkPosition
  rotation: number
  id: string
}) {
  const b = rotatedBounds(p, rotation),
    tool = p.tool ?? 'region',
    points = (
      p.points ?? [
        { x: p.x, y: p.y },
        { x: p.x + (p.w ?? 0), y: p.y + (p.h ?? 0) },
      ]
    ).map((a) => rotatePoint(a, rotation)),
    color = markColour(p),
    width = [1, 2, 4, 6].includes(p.strokeWidth ?? 2)
      ? (p.strokeWidth ?? 2)
      : 2,
    common = {
      stroke: color,
      strokeWidth: width,
      vectorEffect: 'non-scaling-stroke' as const,
      fill: 'none',
    }
  return (
    <svg
      className="review-mark-shape"
      viewBox="0 0 1000 1000"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <marker
          id={id}
          markerWidth="10"
          markerHeight="10"
          refX="8"
          refY="3"
          orient="auto"
          markerUnits="strokeWidth"
        >
          <path d="M0,0 L0,6 L8,3 z" fill={color} />
        </marker>
      </defs>
      {tool === 'pen' ? (
        <polyline
          {...common}
          strokeLinecap="round"
          strokeLinejoin="round"
          points={points.map((a) => `${a.x * 1000},${a.y * 1000}`).join(' ')}
        />
      ) : tool === 'arrow' ? (
        <line
          {...common}
          x1={points[0].x * 1000}
          y1={points[0].y * 1000}
          x2={points.at(-1)!.x * 1000}
          y2={points.at(-1)!.y * 1000}
          markerEnd={`url(#${id})`}
        />
      ) : tool === 'ellipse' ? (
        <ellipse
          {...common}
          cx={(b.x + b.w / 2) * 1000}
          cy={(b.y + b.h / 2) * 1000}
          rx={b.w * 500}
          ry={b.h * 500}
        />
      ) : (
        <rect
          {...common}
          x={b.x * 1000}
          y={b.y * 1000}
          width={b.w * 1000}
          height={b.h * 1000}
          fill={tool === 'highlight' ? color : 'transparent'}
          fillOpacity={tool === 'highlight' ? 0.23 : 0}
          stroke={tool === 'highlight' ? 'none' : color}
        />
      )}
    </svg>
  )
}

function revealMark(layer: HTMLElement | null, id: string) {
  const mark = layer?.querySelector<HTMLElement>(
    `[data-mark-id="${CSS.escape(id)}"]`,
  )
  const scroller = layer?.closest<HTMLElement>('.review-scroll')
  if (mark && scroller) scrollWithin(scroller, mark, 'nearest')
}
