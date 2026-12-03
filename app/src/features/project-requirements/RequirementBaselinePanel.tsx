import { useState } from 'react'
import { Link } from 'react-router'
import { supabase } from '@/lib/supabase'
import { newBriefDocument } from '@/features/briefs/model'
import type { ProjectBriefData } from '@/features/briefs/queries'
import { useRequirementBaselines, baselineLabel } from './queries'
import { briefUrl } from './model'
export default function RequirementBaselinePanel({
  projectId,
  requirementId,
  root,
  brief,
  busy,
  run,
  onApplied,
}: {
  projectId: string
  requirementId: string
  root: boolean
  brief: ProjectBriefData | undefined
  busy: boolean
  onApplied: () => void
  run: <T>(action: () => Promise<T>) => Promise<T | undefined>
}) {
  const query = useRequirementBaselines(projectId),
    baseline = query.data?.find((r) => r.requirementId === requirementId),
    [note, setNote] = useState(''),
    [confirmed, setConfirmed] = useState(false)
  const include = () =>
    run(async () => {
      const r = await supabase.rpc('include_requirement_in_brief', {
        p_requirement_id: requirementId,
        p_expected_version: brief?.brief?.edit_version ?? 0,
        p_initial_document: brief?.brief
          ? null
          : newBriefDocument(brief?.organizationDisciplines),
      })
      if (r.error) throw r.error
      return r.data
    })
  const apply = async () => {
    const result = await run(async () => {
      const r = await supabase.rpc('apply_requirement_brief_baseline', {
        p_requirement_id: requirementId,
        p_revision_id: baseline!.revisionId,
        p_expected_token: baseline!.token,
        p_note: note,
      })
      if (r.error) throw r.error
      return true
    })
    if (result) {
      setConfirmed(false)
      setNote('')
      onApplied()
    }
  }
  return (
    <section className="requirement-baseline-panel">
      <h3>Brief agreement</h3>
      {query.isLoading ? (
        <p role="status">Loading approval record…</p>
      ) : query.isError ? (
        <p role="alert">
          Could not load approval record.{' '}
          <button
            className="requirements-link"
            onClick={() => void query.refetch()}
          >
            Retry
          </button>
        </p>
      ) : (
        <>
          <p
            className={
              baseline?.agreed && !baseline.changed
                ? 'requirements-agreed'
                : 'requirements-muted'
            }
          >
            {baselineLabel(baseline)}
          </p>
          {!root && (
            <p className="requirements-muted">
              Include the parent requirement in the brief to review its agreed
              scope.
            </p>
          )}
          {!baseline && (
            <p className="requirements-muted">
              This requirement has not been included in a client agreement.
            </p>
          )}
          {baseline?.revisionId && (
            <Link
              className="requirements-link"
              to={
                briefUrl(projectId) +
                `?revision=${baseline.revisionId}&step=agreement`
              }
            >
              View saved brief · revision {baseline.revisionNumber}
            </Link>
          )}
          {root &&
            brief?.canManage &&
            (!brief.brief || brief.brief.status === 'draft') &&
            !baseline?.included && (
              <button
                className="requirements-primary"
                disabled={busy || query.isFetching}
                onClick={() => void include()}
              >
                Include in brief
              </button>
            )}
          {brief?.canManage &&
            baseline?.included &&
            (!brief.brief || brief.brief.status === 'draft') && (
              <p className="requirements-muted">
                Edits here update this requirement in the draft brief. Saved
                agreement revisions stay unchanged.
              </p>
            )}
          {brief?.canManage &&
            baseline?.eligible &&
            (!baseline.applied || baseline.changed) && (
              <div className="requirement-baseline-apply">
                <p>
                  Apply the saved, agreed requirement to this working record.
                  Review any newer changes before replacing them.
                </p>
                <label htmlFor="requirement-baseline-note">Review note</label>
                <textarea
                  id="requirement-baseline-note"
                  value={note}
                  maxLength={3000}
                  disabled={busy}
                  onChange={(e) => setNote(e.target.value)}
                />
                <label>
                  <input
                    type="checkbox"
                    checked={confirmed}
                    disabled={busy}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />
                  I reviewed the agreed requirement and any working changes.
                </label>
                <button
                  className="requirements-primary"
                  disabled={busy || !confirmed || !note.trim()}
                  onClick={() => void apply()}
                >
                  Apply agreed requirement
                </button>
              </div>
            )}
        </>
      )}
    </section>
  )
}
