import * as React from 'react'
import { useSearchParams } from 'react-router'
import { MessageSquare, MapPin } from 'lucide-react'
import { EmptyState } from '@/ui/empty-state'
import { Skeleton } from '@/ui/skeleton'
import { Button } from '@/ui/button'
import { useVersionFiles } from '@/features/files/queries'
import { AssignFix } from '@/features/design-review/AssignFix'
import {
  redlineAssignmentText,
  useRedlineFixes,
} from '@/features/design-review/redlineFixes'
import { describeMark, isOpenDrawingMark } from '@/features/design-review/model'
import { useSession } from '@/auth/SessionProvider'
import { useCommentsForVersion, type CommentRow } from './queries'
import {
  useAnnotationsForVersion,
  type AnnotationRow,
} from '@/features/annotations/queries'
import { useAnnotationNumbering } from '@/features/annotations/numbering'
import { useProjectParticipants } from '@/features/participants/queries'
import { CommentComposer } from './CommentComposer'
import { CommentThreadCard } from './CommentThreadCard'
import {
  CommentFilterBar,
  isCommentFilter,
  type CommentFilter,
} from './CommentFilterBar'

interface Props {
  workspaceId: string
  projectId: string
  versionId: string
  canComment: boolean
  canResolve: boolean
  canEditOwn: boolean
  /** Callback to focus a pin in the viewer when the user clicks the pin header. */
  onFocusAnnotation?: (annotationId: string) => void
  designFeedback?: { internal: boolean; scopeControl: React.ReactNode }
}

/**
 * Right-panel Comments tab body. Renders composer, filter bar, then two
 * sections: Pins (annotation-scoped threads) and General (version-scoped
 * threads). Grouping is a client-side reduce over one merged fetch.
 */
export function CommentsPanel({
  workspaceId,
  projectId,
  versionId,
  canComment,
  canResolve,
  canEditOwn,
  onFocusAnnotation,
  designFeedback,
}: Props) {
  const [searchParams, setSearchParams] = useSearchParams()
  const defaultFilter = designFeedback ? 'unresolved' : 'all'
  const requested = searchParams.get('comments')
  const filter =
    isCommentFilter(requested) &&
    (requested !== 'assigned' || designFeedback?.internal)
      ? requested
      : defaultFilter
  const focusedCommentId = searchParams.get('comment')
  const focusedAnnotationId = searchParams.get('annotation')

  const files = useVersionFiles(versionId)
  const annotations = useAnnotationsForVersion(versionId)
  const annotationIds = React.useMemo(
    () => (annotations.data ?? []).map((a) => a.id),
    [annotations.data],
  )
  const comments = useCommentsForVersion(versionId, annotationIds)
  const participants = useProjectParticipants(projectId)
  const numbering = useAnnotationNumbering(versionId)
  const { user } = useSession()
  const assignments = useRedlineFixes(
    versionId,
    Boolean(designFeedback?.internal),
  )
  const fixes = new Map(
    assignments.data?.fixes.map((fix) => [fix.annotationId, fix]),
  )
  const people = assignments.data?.people ?? []

  const setFilter = (v: CommentFilter) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (v === defaultFilter) next.delete('comments')
        else next.set('comments', v)
        return next
      },
      { replace: true },
    )
  }

  if (comments.isLoading || annotations.isLoading) {
    return (
      <div className="space-y-2 p-3">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    )
  }

  if (comments.isError || annotations.isError) {
    return (
      <div className="p-3">
        <EmptyState
          title="Couldn't load comments"
          action={
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                void comments.refetch()
                void annotations.refetch()
              }}
            >
              Retry
            </Button>
          }
        />
      </div>
    )
  }

  const all = comments.data ?? []
  const annotationMap = new Map<string, AnnotationRow>(
    (annotations.data ?? []).map((a) => [a.id, a]),
  )
  const focusedComment = focusedCommentId
    ? all.find((comment) => comment.id === focusedCommentId)
    : undefined
  const linkedMark = focusedAnnotationId ?? focusedComment?.target_annotation_id
  const unavailableFeedback =
    (focusedCommentId && !focusedComment) ||
    (linkedMark &&
      (!annotationMap.has(linkedMark) ||
        annotationMap.get(linkedMark)?.status === 'archived'))
  const grouped = groupThreads(
    all,
    filter,
    user?.id ?? null,
    participants.data ?? [],
    new Set(fixes.keys()),
    focusedAnnotationId,
    focusedCommentId,
  )
  const barePins = (annotations.data ?? []).filter(
    (mark) =>
      mark.status === 'active' &&
      !all.some(
        (comment) =>
          !comment.deleted_at && comment.target_annotation_id === mark.id,
      ) &&
      (mark.id === focusedAnnotationId ||
        filter === 'all' ||
        (filter === 'unresolved' && isOpenDrawingMark(mark, [])) ||
        (filter === 'assigned' && fixes.has(mark.id))),
  )
  const marksByPage = new Map<
    string,
    { file: string; page: number | null; threads: Thread[] }
  >()
  for (const thread of grouped.pins) {
    const mark = annotationMap.get(thread.root.target_annotation_id ?? '')
    if (designFeedback && mark?.status === 'archived') continue
    if (
      designFeedback &&
      mark &&
      filter === 'unresolved' &&
      mark.id !== focusedAnnotationId &&
      thread.root.id !== focusedCommentId &&
      !thread.replies.some((reply) => reply.id === focusedCommentId) &&
      !isOpenDrawingMark(mark, [thread.root])
    )
      continue
    const file =
      files.data?.find((item) => item.id === mark?.version_file_id)
        ?.display_name ?? ''
    const key = designFeedback
      ? (mark?.version_file_id ?? '') + ':' + (mark?.page_number ?? '')
      : ''
    const group = marksByPage.get(key) ?? {
      file,
      page: mark?.page_number ?? null,
      threads: [],
    }
    group.threads.push(thread)
    marksByPage.set(key, group)
  }
  const rootsByMark = new Map<string, CommentRow[]>()
  for (const comment of all) {
    if (
      comment.deleted_at ||
      comment.parent_comment_id ||
      !comment.target_annotation_id
    )
      continue
    const roots = rootsByMark.get(comment.target_annotation_id) ?? []
    roots.push(comment)
    rootsByMark.set(comment.target_annotation_id, roots)
  }
  const markGroups = [...marksByPage.values()].sort(
    (first, second) =>
      first.file.localeCompare(second.file) ||
      (first.page ?? 0) - (second.page ?? 0),
  )
  const assignmentFor = (mark: AnnotationRow) => {
    const fix = fixes.get(mark.id)
    const canAssign =
      assignments.data?.canAssign &&
      (fix || people.length > 0) &&
      (fix || isOpenDrawingMark(mark, rootsByMark.get(mark.id) ?? [])) &&
      ['point', 'region', 'page_point', 'page_region'].includes(
        mark.anchor_kind,
      )
    if (!fix && !canAssign) return null
    return (
      <div className="review-assignment-actions flex flex-wrap items-center gap-x-3 text-xs">
        {fix && <p>{redlineAssignmentText(fix, people)}</p>}
        {canAssign && (
          <AssignFix
            annotationId={mark.id}
            number={numbering.numberFor(mark.id)}
            fix={fix}
            people={people}
          />
        )}
      </div>
    )
  }

  return (
    <div
      className={
        designFeedback ? 'review-feedback-list' : 'flex flex-col gap-3 p-3'
      }
    >
      <div
        className={
          designFeedback
            ? 'review-feedback-filters'
            : 'flex items-center justify-between gap-2'
        }
      >
        {designFeedback?.scopeControl}
        <CommentFilterBar
          value={filter}
          onChange={setFilter}
          showAssigned={Boolean(assignments.data)}
        />
      </div>

      {designFeedback && unavailableFeedback && (
        <p role="status" className="review-muted">
          The linked feedback is no longer available on this revision.
        </p>
      )}
      {assignments.isError && (
        <p role="alert" className="text-xs">
          Could not load assignments.{' '}
          <button
            type="button"
            className="auth-link"
            onClick={() => void assignments.refetch()}
          >
            Retry
          </button>
        </p>
      )}
      {canComment && !designFeedback && (
        <CommentComposer
          target={{
            workspaceId,
            projectId,
            versionId,
            scope: { kind: 'version' },
          }}
          compactUntilFocus
          placeholder="Start a discussion on this version…"
        />
      )}

      {markGroups.length === 0 &&
      grouped.general.length === 0 &&
      barePins.length === 0 ? (
        <EmptyState
          title={
            designFeedback && filter === 'unresolved'
              ? 'No open feedback'
              : filter === 'all'
                ? 'No comments yet'
                : `No comments match "${filterLabel(filter)}"`
          }
          description={
            filter === 'all'
              ? designFeedback
                ? 'Add a comment below.'
                : 'Start a discussion above.'
              : undefined
          }
          action={
            filter !== 'all' ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setFilter('all')}
              >
                Clear filter
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          {markGroups.map(({ file, page, threads }) => (
            <section
              key={threads[0].root.id}
              className="space-y-2"
              aria-label={
                designFeedback
                  ? [file, page ? 'Page ' + page : 'Drawing marks']
                      .filter(Boolean)
                      .join(' · ')
                  : 'Pins'
              }
            >
              {!designFeedback && (
                <SectionHeader icon={<MapPin className="h-3.5 w-3.5" />}>
                  {designFeedback
                    ? [file, page ? 'Page ' + page : 'Drawing marks']
                        .filter(Boolean)
                        .join(' · ')
                    : 'Pins'}
                </SectionHeader>
              )}
              {threads.map(({ root, replies }, index) => {
                const ann = root.target_annotation_id
                  ? annotationMap.get(root.target_annotation_id)
                  : undefined
                const num = ann ? numbering.numberFor(ann.id) : undefined
                const firstThread =
                  threads.findIndex(
                    (thread) => thread.root.target_annotation_id === ann?.id,
                  ) === index
                return (
                  <CommentThreadCard
                    key={root.id}
                    root={root}
                    replies={replies}
                    participants={participants.data ?? []}
                    workspaceId={workspaceId}
                    projectId={projectId}
                    versionId={versionId}
                    headerLabel={
                      designFeedback ? (
                        <>
                          <span className="review-feedback-number">
                            {num ?? '?'}
                          </span>
                          <span>Redline</span>
                        </>
                      ) : (
                        `${files.data?.find((f) => f.id === ann?.version_file_id)?.display_name ?? ''} · ${ann ? describeMark(ann.anchor_kind, ann.page_number) : 'Pin'} · #${num ?? '?'}`
                      )
                    }
                    headerAction={
                      ann && onFocusAnnotation ? (
                        <button
                          type="button"
                          onClick={() => onFocusAnnotation(ann.id)}
                          className={
                            designFeedback
                              ? 'review-feedback-page'
                              : 'text-[var(--color-state-open)] hover:underline'
                          }
                          aria-label={`Focus pin #${num ?? '?'} in viewer${designFeedback && ann.page_number ? ` · Page ${ann.page_number}` : ''}`}
                        >
                          {designFeedback ? (
                            ann.page_number ? (
                              `Page ${ann.page_number}`
                            ) : (
                              'Locate mark'
                            )
                          ) : (
                            <MapPin className="h-3.5 w-3.5" />
                          )}
                        </button>
                      ) : undefined
                    }
                    footer={
                      designFeedback && ann && firstThread
                        ? assignmentFor(ann)
                        : undefined
                    }
                    compact={Boolean(designFeedback)}
                    canComment={canComment}
                    canResolve={canResolve}
                    canEditOwn={canEditOwn}
                    focused={
                      root.id === focusedCommentId ||
                      replies.some((reply) => reply.id === focusedCommentId) ||
                      (Boolean(root.target_annotation_id) &&
                        root.target_annotation_id === focusedAnnotationId)
                    }
                  />
                )
              })}
            </section>
          ))}
          {grouped.general.length > 0 && (
            <section className="space-y-2">
              <SectionHeader icon={<MessageSquare className="h-3.5 w-3.5" />}>
                General
              </SectionHeader>
              {grouped.general.map(({ root, replies }) => (
                <CommentThreadCard
                  key={root.id}
                  root={root}
                  replies={replies}
                  participants={participants.data ?? []}
                  workspaceId={workspaceId}
                  projectId={projectId}
                  versionId={versionId}
                  compact={Boolean(designFeedback)}
                  canComment={canComment}
                  canResolve={canResolve}
                  canEditOwn={canEditOwn}
                  focused={
                    root.id === focusedCommentId ||
                    replies.some((reply) => reply.id === focusedCommentId)
                  }
                />
              ))}
            </section>
          )}

          {/*
           * Bare pins (annotation created but no comment yet) surface a
           * placeholder thread card so the pin is still visible + jumpable
           * from the panel.
           */}
          <BarePinsSection
            annotations={barePins}
            assignmentFor={designFeedback ? assignmentFor : undefined}
            numbering={numbering}
            focusedAnnotationId={focusedAnnotationId}
            workspaceId={workspaceId}
            projectId={projectId}
            versionId={versionId}
            canComment={canComment}
            onFocusAnnotation={onFocusAnnotation}
          />
        </>
      )}
      {canComment && designFeedback && (
        <div className="review-feedback-composer">
          <CommentComposer
            target={{
              workspaceId,
              projectId,
              versionId,
              scope: { kind: 'version' },
            }}
            placeholder="Comment on this version…"
          />
        </div>
      )}
    </div>
  )
}

function SectionHeader({
  icon,
  children,
}: {
  icon: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wide text-[var(--color-text-subtle)]">
      {icon}
      {children}
    </div>
  )
}

function BarePinsSection({
  annotations,
  assignmentFor,
  numbering,
  focusedAnnotationId,
  workspaceId,
  projectId,
  versionId,
  canComment,
  onFocusAnnotation,
}: {
  annotations: AnnotationRow[]
  assignmentFor?: (mark: AnnotationRow) => React.ReactNode
  numbering: ReturnType<typeof useAnnotationNumbering>
  focusedAnnotationId: string | null
  workspaceId: string
  projectId: string
  versionId: string
  canComment: boolean
  onFocusAnnotation?: (id: string) => void
}) {
  if (annotations.length === 0) return null
  return (
    <section className="space-y-2">
      <SectionHeader icon={<MapPin className="h-3.5 w-3.5" />}>
        Pins without a comment
      </SectionHeader>
      {annotations.map((a) => {
        const focused = a.id === focusedAnnotationId
        return (
          <div
            key={a.id}
            className={
              'space-y-2 rounded-[var(--radius-md)] border p-3 ' +
              (focused
                ? 'border-[var(--color-border-strong)] bg-[var(--color-surface-2)]'
                : 'border-[var(--color-border)] bg-[var(--color-surface)]')
            }
          >
            <div className="flex items-center gap-2">
              {onFocusAnnotation && (
                <button
                  type="button"
                  onClick={() => onFocusAnnotation(a.id)}
                  className="text-[var(--color-state-open)] hover:underline"
                  aria-label={`Focus pin #${numbering.numberFor(a.id) ?? '?'} in viewer`}
                >
                  <MapPin className="h-3.5 w-3.5" />
                </button>
              )}
              <span className="text-xs font-semibold">
                {assignmentFor ? 'Redline' : 'Pin'} #
                {numbering.numberFor(a.id) ?? '?'}
              </span>
            </div>
            {assignmentFor?.(a)}
            {canComment && (
              <CommentComposer
                target={{
                  workspaceId,
                  projectId,
                  versionId,
                  scope: { kind: 'annotation', annotationId: a.id },
                }}
                compactUntilFocus={!focused}
                placeholder="Start the thread on this pin…"
                autoFocus={focused}
              />
            )}
          </div>
        )
      })}
    </section>
  )
}

interface Thread {
  root: CommentRow
  replies: CommentRow[]
}

function groupThreads(
  all: CommentRow[],
  filter: CommentFilter,
  currentUserId: string | null,
  participants: import('@/features/participants/queries').Participant[],
  assigned: Set<string>,
  focusedAnnotation: string | null,
  focusedComment: string | null,
): { pins: Thread[]; general: Thread[] } {
  const roots = all.filter((c) => c.parent_comment_id === null)
  const byParent = new Map<string, CommentRow[]>()
  for (const c of all) {
    if (c.parent_comment_id) {
      const list = byParent.get(c.parent_comment_id) ?? []
      list.push(c)
      byParent.set(c.parent_comment_id, list)
    }
  }

  const passes = (root: CommentRow, replies: CommentRow[]): boolean => {
    if (
      filter === 'all' ||
      root.id === focusedComment ||
      replies.some((reply) => reply.id === focusedComment) ||
      (focusedAnnotation && root.target_annotation_id === focusedAnnotation)
    )
      return true
    if (filter === 'assigned')
      return (
        !!root.target_annotation_id && assigned.has(root.target_annotation_id)
      )
    if (filter === 'unresolved') return root.resolved_at === null
    if (filter === 'mine')
      return [root, ...replies].some(
        (c) => c.author_profile_id === currentUserId,
      )
    if (filter === 'mentions') {
      if (!currentUserId) return false
      const me = participants.find((p) => p.profileId === currentUserId)
      if (!me) return false
      // Plain-text mention match: "@{DisplayName}" appearing in any comment body
      const needle = `@${me.displayName}`
      return [root, ...replies].some((c) => c.body.includes(needle))
    }
    return true
  }

  const pins: Thread[] = []
  const general: Thread[] = []
  for (const root of roots) {
    const replies = (byParent.get(root.id) ?? []).sort((a, b) =>
      a.created_at.localeCompare(b.created_at),
    )
    if (!passes(root, replies)) continue
    if (root.target_annotation_id) pins.push({ root, replies })
    else if (root.target_version_id) general.push({ root, replies })
  }
  return { pins, general }
}

function filterLabel(f: CommentFilter): string {
  return f === 'unresolved'
    ? 'Unresolved'
    : f === 'mine'
      ? 'Mine'
      : f === 'assigned'
        ? 'Assigned fixes'
        : '@ Mentions me'
}
