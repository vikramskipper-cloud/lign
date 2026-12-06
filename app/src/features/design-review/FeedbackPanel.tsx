import { feedbackRevisionParams } from '@/features/design-workspace/panelRoute'
import { ReviewSelect } from './ReviewSelect'
import { redlineAssignmentText, useRedlineFixes } from './redlineFixes'
import { useId, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import type { AssetVersionRow } from '@/features/design-workspace/queries'
import { SheetComparison } from './VersionComparison'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import { humanizeError } from '@/features/shared/errors'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogBody,
  DialogHeader,
  DialogFooter,
} from '@/ui/dialog'
interface Feedback {
  commentId: string
  body: string
  authorName: string
  sourceVersionId: string
  sourceSequence: number
  annotationId: string | null
  page: number | null
  fileId: string | null
  state: 'open' | 'addressed' | 'verified' | 'reopened'
  eventId: string | null
  targetVersionId: string | null
  targetSequence: number | null
  note: string | null
  actorName: string | null
  at: string | null
  canAddress: boolean
  canVerify: boolean
  canReopen: boolean
}
export function FeedbackPanel({
  versionId,
  versions,
  workspaceId,
  projectId,
  assetId,
  isInternal,
  scopeControl,
}: {
  versionId: string
  versions: AssetVersionRow[]
  workspaceId: string
  projectId: string
  assetId: string
  isInternal: boolean
  scopeControl?: ReactNode
}) {
  const feedbackFormId = useId()
  const [comparisonReady, setComparisonReady] = useState(false)
  const [params, setParams] = useSearchParams()
  const filter = params.get('historyFilter') === 'all' ? 'all' : 'open'
  const { user } = useSession(),
    qc = useQueryClient(),
    [action, setAction] = useState<{
      row: Feedback
      kind: 'addressed' | 'verified' | 'reopened'
    } | null>(null),
    [note, setNote] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const assignments = useRedlineFixes(versionId, isInternal)
  const fixes = new Map(
    assignments.data?.fixes.map((fix) => [fix.annotationId, fix]),
  )
  const query = useQuery({
    queryKey: ['design-revision-feedback', user?.id, versionId],
    refetchInterval: 15000,
    queryFn: async () => {
      const r = await supabase.rpc('get_design_revision_feedback', {
        p_version_id: versionId,
      })
      if (r.error) throw r.error
      return r.data as { rows: Feedback[]; sequence: number }
    },
  })
  const begin = (
    row: Feedback,
    kind: 'addressed' | 'verified' | 'reopened',
  ) => {
    setComparisonReady(false)
    setAction({ row, kind })
    setNote('')
    setError('')
  }
  const save = async () => {
    if (!action || busy) return
    setBusy(true)
    setError('')
    try {
      const target =
        action.kind === 'addressed' ? versionId : action.row.targetVersionId
      const r = await supabase.rpc('transition_design_feedback', {
        p_comment_id: action.row.commentId,
        p_target_version_id: target,
        p_expected_event_id:
          target === action.row.targetVersionId ? action.row.eventId : null,
        p_action: action.kind,
        p_note: note,
      })
      if (r.error) throw r.error
      await qc.invalidateQueries({ queryKey: ['design-revision-feedback'] })
      setAction(null)
    } catch (e) {
      setError(humanizeError(e))
      void query.refetch()
    } finally {
      setBusy(false)
    }
  }
  const comparison =
    action?.kind === 'verified' &&
    action.row.annotationId &&
    action.row.targetVersionId &&
    action.row.fileId
      ? {
          earlierId: action.row.sourceVersionId,
          laterId: action.row.targetVersionId,
          redline: {
            fileId: action.row.fileId,
            annotationId: action.row.annotationId,
            page: action.row.page,
          },
        }
      : null

  function feedbackForm(canSave: boolean) {
    return (
      <form
        id={feedbackFormId}
        className="review-feedback-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (canSave && !busy && note.trim()) void save()
        }}
      >
        {!canSave && (
          <p className="review-muted">
            Match the revised sheet to the original redline to verify this fix.
          </p>
        )}
        <label htmlFor="feedback-note">Review note</label>
        <textarea
          id="feedback-note"
          value={note}
          maxLength={3000}
          disabled={busy}
          onChange={(event) => setNote(event.target.value)}
          rows={comparison ? 2 : 4}
        />
        {error && <p role="alert">{error}</p>}

      </form>
    )
  }

  const rows =
    query.data?.rows.filter(
      (r) => filter === 'all' || r.state !== 'verified',
    ) ?? []
  return (
    <section
      className="review-feedback"
      aria-label="Feedback from earlier versions"
    >
      <h2>Feedback from earlier versions</h2>
      <p className="review-muted">
        Marks stay on their original drawings. Track the fix in a later version.
      </p>
      <div className="review-feedback-filters">
        {scopeControl}
        <ReviewSelect
          label="Show"
          value={filter}
          options={[
            { value: 'open', label: 'Open feedback' },
            { value: 'all', label: 'All feedback' },
          ]}
          onChange={(value) => {
            const next = new URLSearchParams(params)
            if (value === 'all') next.set('historyFilter', 'all')
            else next.delete('historyFilter')
            setParams(next, { replace: true })
          }}
        />
      </div>
      {query.isPending ? (
        <p role="status">Loading feedback…</p>
      ) : query.isError ? (
        <p role="alert">
          Could not load feedback.{' '}
          <button onClick={() => void query.refetch()}>Retry</button>
        </p>
      ) : !rows.length ? (
        <p className="review-feedback-empty">
          {filter === 'all'
            ? 'No feedback from earlier versions.'
            : 'No outstanding feedback from earlier versions.'}
        </p>
      ) : (
        rows.map((r) => {
          const fix = r.annotationId ? fixes.get(r.annotationId) : undefined
          const original = feedbackRevisionParams(params, 'current')
          original.set('feedbackReturn', versionId)
          if (filter === 'all') original.set('historyFilter', 'all')
          if (r.annotationId) original.set('annotation', r.annotationId)
          else original.set('comment', r.commentId)
          return (
            <article key={r.commentId} className="review-feedback-card">
              <p className="review-muted">
                {r.authorName ?? 'Project participant'} · v{r.sourceSequence}
                {r.page ? ` · page ${r.page}` : ''}
              </p>
              <p className="review-feedback-body">{r.body}</p>
              {fix && (
                <p className="review-muted">
                  {redlineAssignmentText(fix, assignments.data?.people ?? [])}
                </p>
              )}
              <span className={'review-feedback-status state-' + r.state}>
                {r.state === 'addressed'
                  ? `Addressed in v${r.targetSequence} · awaiting verification`
                  : r.state === 'verified'
                    ? `Verified in v${r.targetSequence}`
                    : r.state === 'reopened'
                      ? 'Reopened'
                      : 'Open'}
              </span>
              {r.note && (
                <p className="review-muted">
                  {r.actorName}: {r.note}
                </p>
              )}
              <Link
                to={`/workspace/${workspaceId}/project/${projectId}/asset/${assetId}/v/${r.sourceVersionId}${r.fileId ? '/file/' + r.fileId : ''}?${original}`}
              >
                Open original feedback →
              </Link>
              <div className="review-feedback-actions">
                {r.canAddress && (
                  <button onClick={() => begin(r, 'addressed')}>
                    Mark addressed in v{query.data?.sequence}
                  </button>
                )}
                {r.canVerify && (
                  <button onClick={() => begin(r, 'verified')}>
                    {r.annotationId && r.fileId
                      ? 'Compare and verify V'
                      : 'Verify in v'}
                    {r.targetSequence}
                  </button>
                )}
                {r.canReopen && (
                  <button onClick={() => begin(r, 'reopened')}>Reopen</button>
                )}
              </div>
            </article>
          )
        })
      )}
      <Dialog
        open={!!action}
        onOpenChange={(open) => {
          if (!open && !busy) setAction(null)
        }}
      >
        <DialogContent
          size={comparison ? 'xl' : 'md'}
          className={
            comparison
              ? 'lign-warm review-compare-dialog'
              : 'lign-warm review-note-dialog'
          }
        >
          <DialogHeader>
            <DialogTitle>
              {action?.kind === 'addressed'
                ? 'Record the fix'
                : action?.kind === 'verified'
                  ? 'Verify the fix'
                  : 'Reopen feedback'}
            </DialogTitle>
            <DialogDescription>
              {action?.kind === 'addressed'
                ? `Describe what changed in version ${query.data?.sequence}. The reviewer still needs to verify it.`
                : action?.kind === 'verified'
                  ? `Confirm that you checked version ${action.row.targetSequence} against the original feedback.`
                  : 'Describe what still needs to change.'}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            {comparison && (
              <div className="review-verification-context">
                <p>
                  <strong>Original redline</strong> · {action?.row.body}
                </p>
                {action?.row.note && (
                  <p>
                    <strong>Fix recorded</strong> · {action.row.note}
                  </p>
                )}
              </div>
            )}
            {comparison ? (
              <SheetComparison
                key={action?.row.commentId}
                versions={versions}
                onVerificationReady={setComparisonReady}
                {...comparison}
              >
                {feedbackForm}
              </SheetComparison>
            ) : (
              feedbackForm(true)
            )}
          </DialogBody>
          <DialogFooter>
            <button
              type="button"
              data-modal-cancel
              disabled={busy}
              onClick={() => setAction(null)}
            >
              Cancel
            </button>
            <button
              type="submit"
              form={feedbackFormId}
              disabled={
                busy || (Boolean(comparison) && !comparisonReady) || !note.trim()
              }
            >
              {busy ? 'Saving…' : 'Save feedback update'}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
