import { absolute } from '@/lib/formatDate'
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { useProjectStudioBrand } from '@/features/organization/preferences'
import { planningRpc, panel, help } from '@/features/planning/queries'
import { Button } from '@/ui/button'
import { humanizeError } from '@/features/shared/errors'
import type { BriefItem } from './model'
type Row = {
  approvals?: {
    participantId: string
    name: string
    decision: string | null
    note: string | null
  }[]
  myDecision?: string | null
  approverCount?: number
  agreedApprovers?: number
  item: BriefItem
  sequence: number
  fingerprint: string
  status: 'agreed' | 'changes_requested' | 'pending'
  invalidated: boolean
  eligible: boolean
  origin: string
  note: string
  decidedBy: string
  decidedAt: string
  carriedFromNumber: number | null
  dependencies: { id: string; title: string; agreed: boolean }[]
  existing: { id: string; code: string; status: string } | null
  previous: {
    id: string
    code: string
    title: string
    description: string
    status: string
  } | null
  manualEdits: boolean
  impact: { assets: number; assessments: number; proposals: number } | null
  activationToken: string
  history: {
    revision: number
    decision: string
    origin: string
    note: string
    actorName: string
    at: string
  }[]
}
type Data = {
  number: number
  current: boolean
  workingDraft: boolean
  wholeAgreed: boolean
  canDecide: boolean
  canActivate: boolean
  agreedCount: number
  eligibleCount: number
  reworkCount: number
  pendingCount: number
  rows: Row[]
}
export default function BriefItemAgreements({
  projectId,
  revisionId,
  version,
  savedReady,
  onChanged,
}: {
  projectId: string
  revisionId: string
  version: number
  savedReady: boolean
  onChanged: () => void
}) {
  const policy = useProjectStudioBrand(projectId)
  const { user } = useSession(),
    qc = useQueryClient(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [note, setNote] = useState('')
  const query = useQuery({
    queryKey: [
      'brief-item-agreements',
      user?.id,
      projectId,
      revisionId,
      version,
    ],
    queryFn: () =>
      planningRpc<Data>('get_brief_item_agreements', {
        p_project_id: projectId,
        p_revision_id: revisionId,
      }),
  })
  const run = async (name: string, args: Record<string, unknown>) => {
    setBusy(true)
    setError('')
    try {
      await planningRpc(name, {
        p_project_id: projectId,
        p_revision_id: revisionId,
        ...args,
      })
      onChanged()
      await Promise.all(
        [
          'brief-item-agreements',
          'project-brief',
          'project-proposal',
          'project-journey',
          'brief-feedback',
          'brief-reconciliation',
          'requirements',
          'project',
        ].map((key) => qc.invalidateQueries({ queryKey: [key] })),
      )
      return true
    } catch (e) {
      setError(humanizeError(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  if (query.isLoading) return <p role="status">Loading item agreements…</p>
  if (query.isError || !query.data)
    return (
      <p role="alert">
        Could not load item agreements.{' '}
        <button className="auth-link" onClick={() => void query.refetch()}>
          Retry
        </button>
      </p>
    )
  const d = { ...query.data, canDecide: query.data.canDecide && policy.data?.partialBrief !== false }
  if (!d.rows.length) return null
  const disabled = !savedReady || busy || query.isFetching
  return (
    <section className={panel + ' space-y-4'} aria-label="Item agreements">
      <header>
        <h2 className="text-lg font-semibold">
          {d.wholeAgreed
            ? 'Fully agreed brief'
            : d.agreedCount === d.rows.length
              ? 'All items agreed · finalize this revision'
              : d.agreedCount
                ? 'Partially agreed brief'
                : 'Agreement by requirement'}
        </h2>
        <p className={'mt-2 ' + help}>
          {d.agreedCount} agreed · {d.reworkCount} changes requested ·{' '}
          {d.pendingCount} pending. Decisions apply to each requirement or
          preference and its shared brief context.
        </p>
        <p className={'mt-2 ' + help}>
          Unchanged accepted items can carry into the next revision. Changes to
          an item, its dependencies, the assigned client or shared context
          require fresh agreement. Detailed design still requires an internally
          reviewed, client-accepted proposal.
        </p>
      </header>
      {!savedReady && (
        <p role="status" className={help}>
          Save or discard your edits and finish uploads before recording
          decisions or activating accepted scope. These statuses describe the
          saved brief.
        </p>
      )}
      {d.workingDraft && (
        <p className={help}>
          Working draft: accepted items below still match the last requested
          revision. Changed items need fresh agreement after the next request.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}{' '}
          <button className="auth-link" onClick={() => void query.refetch()}>
            Reload decisions
          </button>
        </p>
      )}
      {d.rows.map((row) => (
        <AgreementRow
          key={row.item.id + ':' + row.sequence + ':' + row.fingerprint}
          row={row}
          data={d}
          disabled={disabled}
          run={run}
        />
      ))}
      {d.canDecide && d.agreedCount > 0 && d.agreedCount < d.rows.length && (
        <div className="space-y-3 border-t pt-4">
          <label className="block text-sm">
            What remains to be reworked or reviewed?
            <textarea
              className="auth-field mt-1 min-h-20 w-full"
              maxLength={5000}
              value={note}
              disabled={disabled}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <Button
            variant="secondary"
            disabled={disabled || !note.trim()}
            onClick={() =>
              void run('submit_partial_brief_review', {
                p_expected_version: version,
                p_note: note,
              })
            }
          >
            Send partial decisions for rework
          </Button>
          <p className={help}>
            Reopens the working draft while preserving unchanged accepted items.
            Item change requests are added to feedback tracking.
          </p>
        </div>
      )}
      {d.canDecide && d.agreedCount === d.rows.length && (
        <p className="text-sm">
          All items are agreed. Review the complete package and use “Agree this
          revision” below to finalize the brief.
        </p>
      )}
    </section>
  )
}
function AgreementRow({
  row: r,
  data: d,
  disabled,
  run,
}: {
  row: Row
  data: Data
  disabled: boolean
  run: (name: string, args: Record<string, unknown>) => Promise<boolean>
}) {
  const [note, setNote] = useState(''),
    [context, setContext] = useState(false),
    [ack, setAck] = useState(false)
  const impact = r.impact,
    needsNote =
      r.manualEdits ||
      Boolean(
        impact && impact.assets + impact.assessments + impact.proposals > 0,
      ) ||
      Boolean(
        r.previous && ['archived', 'superseded'].includes(r.previous.status),
      )
  const decide = (decision: string) =>
    run('decide_brief_item', {
      p_item_id: r.item.id,
      p_expected_sequence: r.sequence,
      p_fingerprint: r.fingerprint,
      p_decision: decision,
      p_note: note,
      p_confirm_context: context,
    })
  return (
    <details className="rounded-lg border border-[var(--line)] p-4">
      <summary className="cursor-pointer break-words text-sm font-medium">
        {r.item.title}
        <span className="ml-2 text-xs">
          {r.status === 'agreed'
            ? 'Agreed'
            : r.status === 'changes_requested'
              ? 'Changes requested'
              : 'Pending'}
          {r.status === 'agreed' && r.carriedFromNumber
            ? ` · carried from revision ${r.carriedFromNumber}`
            : ''}
          {r.existing?.status === 'active'
            ? ` · ${r.existing.code} active`
            : r.status === 'agreed' && !r.eligible
              ? ' · dependencies pending'
              : ''}
        </span>
      </summary>
      <div className="mt-4 space-y-3">
        <p className="whitespace-pre-wrap text-sm">{r.item.detail}</p>
        <p className={help}>Check: {r.item.acceptance}</p>
        {r.invalidated && (
          <p className="text-sm">
            Previous agreement no longer matches this saved item or its context.
            Fresh agreement is required.
          </p>
        )}
        {r.dependencies.length > 0 && (
          <div className={help}>
            Depends on:{' '}
            {r.dependencies
              .map((x) => `${x.title} (${x.agreed ? 'agreed' : 'pending'})`)
              .join(' · ')}
          </div>
        )}
        {r.decidedBy && (
          <p className={help}>
            {r.decidedBy} · {absolute(r.decidedAt)}
          </p>
        )}
        {r.note && <p className="whitespace-pre-wrap text-sm">{r.note}</p>}
        {Boolean(r.approverCount && r.approverCount > 1) && (
          <p className={help}>
            {r.status === 'agreed' ? r.approverCount : r.agreedApprovers} of{' '}
            {r.approverCount} approvers agreed
            {r.myDecision === 'agreed' && r.status !== 'agreed'
              ? ' · You agreed'
              : ''}
          </p>
        )}
        {Boolean(r.approvals && r.approvals.length > 1) && (
          <details>
            <summary className="auth-link cursor-pointer text-sm">
              Client responses
            </summary>
            {r.approvals?.map((a) => (
              <p key={a.participantId} className={help}>
                {a.name} ·{' '}
                {a.decision === 'agreed'
                  ? 'Agreed'
                  : a.decision === 'changes_requested'
                    ? 'Changes requested'
                    : r.origin === 'carry' && r.status === 'agreed'
                      ? 'Agreed in previous revision'
                      : 'Waiting'}
                {a.note && <span className="block">{a.note}</span>}
              </p>
            ))}
          </details>
        )}
        {d.canDecide && (
          <div className="space-y-3">
            <label className="block text-sm">
              Item note or requested change
              <textarea
                aria-label={`Note for ${r.item.title}`}
                className="auth-field mt-1 min-h-20 w-full"
                maxLength={5000}
                value={note}
                disabled={disabled}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={context}
                disabled={disabled}
                onChange={(e) => setContext(e.target.checked)}
              />
              I reviewed this item, its dependencies and the shared brief
              context, references and files.
            </label>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={
                  disabled ||
                  !context ||
                  r.status === 'agreed' ||
                  r.myDecision === 'agreed'
                }
                onClick={() => void decide('agreed')}
              >
                Agree item
              </Button>
              <Button
                variant="secondary"
                disabled={disabled || !note.trim()}
                onClick={() => void decide('changes_requested')}
              >
                Request item changes
              </Button>
            </div>
          </div>
        )}
        {d.canActivate && r.eligible && r.existing?.status !== 'active' && (
          <div className="space-y-3 border-t pt-3">
            <h3 className="text-sm font-medium">
              Activate accepted requirement
            </h3>
            {r.previous && (
              <div className="text-sm">
                <p>
                  Existing requirement: {r.previous.code} · {r.previous.title} (
                  {r.previous.status})
                </p>
                <p className="whitespace-pre-wrap">{r.previous.description}</p>
                <p>
                  {r.manualEdits
                    ? 'Contains manual edits. Review before replacing.'
                    : 'No manual edits detected.'}
                </p>
                {impact && (
                  <p>
                    Linked work: {impact.assets} designs · {impact.assessments}{' '}
                    assessments · {impact.proposals} proposals
                  </p>
                )}
              </div>
            )}
            <p className={help}>
              Creates or reuses this accepted requirement. Replacements preserve
              the previous requirement and linked work in history. Unresolved
              items are left pending.
            </p>
            <label className="block text-sm">
              Activation review note{needsNote ? ' (required)' : ' (optional)'}
              <textarea
                className="auth-field mt-1 w-full"
                maxLength={3000}
                disabled={disabled}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={ack}
                disabled={disabled}
                onChange={(e) => setAck(e.target.checked)}
              />
              I reviewed this accepted scope, existing requirement, manual edits
              and linked work.
            </label>
            <Button
              disabled={disabled || !ack || (needsNote && !note.trim())}
              onClick={() =>
                void run('activate_accepted_brief_item', {
                  p_item_id: r.item.id,
                  p_expected_token: r.activationToken,
                  p_acknowledge: ack,
                  p_note: note,
                })
              }
            >
              Activate accepted item
            </Button>
          </div>
        )}
        {r.history.length > 0 && (
          <details>
            <summary className="auth-link cursor-pointer text-xs">
              Decision history
            </summary>
            {r.history.map((h, i) => (
              <p key={i} className={'mt-2 ' + help}>
                Revision {h.revision} · {h.decision.replaceAll('_', ' ')} ·{' '}
                {h.actorName} · {absolute(h.at)}
                {h.origin === 'carry' ? ' · carried forward' : ''}
                {h.note ? ` — ${h.note}` : ''}
              </p>
            ))}
          </details>
        )}
      </div>
    </details>
  )
}
