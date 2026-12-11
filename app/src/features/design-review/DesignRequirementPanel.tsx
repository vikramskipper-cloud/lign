import { absolute } from '@/lib/formatDate'
import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { qk } from '@/lib/queryKeys'
import { Button } from '@/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  DialogBody,
  DialogHeader,
} from '@/ui/dialog'
import { useProjectAreas } from '@/features/areas/queries'
import { useAnnotationsForVersion } from '@/features/annotations/queries'
import { computeNumbering } from '@/features/annotations/numbering'
import { humanizeError } from '@/features/shared/errors'
import type { AssessmentStatus } from '@/features/requirements/queries'
import {
  briefUrl,
  requirementsUrl,
} from '@/features/project-requirements/model'
import {
  checkLabels,
  useDesignChecklist,
  type ChecklistRow,
} from './requirementChecks'

export function DesignRequirementPanel({
  workspaceId,
  projectId,
  assetId,
  versionId,
  sequence,
  canEdit,
  canAssess,
}: {
  workspaceId: string
  projectId: string
  assetId: string
  versionId: string
  sequence: number
  canEdit: boolean
  canAssess: boolean
}) {
  const checklist = useDesignChecklist(versionId)
  const spaces = useProjectAreas(projectId)
  const [params] = useSearchParams()
  const requestedRequirement = params.get('requirement')
  const requestedCard = useRef<HTMLElement>(null)
  const queryClient = useQueryClient()
  const [selected, setSelected] = useState<ChecklistRow | null>(null)
  const [spaceDraft, setSpaceDraft] = useState<{
    expected: string[]
    selected: string[]
  } | null>(null)
  const saveSpaces = useMutation({
    mutationFn: async (draft: NonNullable<typeof spaceDraft>) => {
      const { error } = await supabase.rpc('set_design_spaces', {
        p_asset_id: assetId,
        p_area_ids: draft.selected,
        p_expected_area_ids: draft.expected,
      })
      if (error) throw error
    },
    onSuccess: async () => {
      setSpaceDraft(null)
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['design-requirement-checklist'],
        }),
        queryClient.invalidateQueries({
          queryKey: ['space-design-coverage', projectId],
        }),
      ])
      toast.success('Design spaces updated')
    },
    onError: (error) => toast.error(humanizeError(error)),
  })
  useEffect(() => {
    requestedCard.current?.scrollIntoView({ block: 'nearest' })
  }, [requestedRequirement, checklist.data])

  if (checklist.isLoading)
    return (
      <p className="p-4" role="status">
        Loading requirements…
      </p>
    )
  if (checklist.isError || !checklist.data)
    return (
      <p className="p-4" role="alert">
        Could not load design requirements.{' '}
        <button className="underline" onClick={() => void checklist.refetch()}>
          Retry
        </button>
      </p>
    )
  const { rows, areaIds, history } = checklist.data
  const active = rows.filter((row) => row.context.status === 'active')
  const verified = active.filter(
    (row) => row.result?.status === 'satisfied' && !row.result.needsRecheck,
  ).length
  const base = `/workspace/${workspaceId}/project/${projectId}/asset/${assetId}/v/${versionId}`
  const evidence = (id: string) => `${base}?tab=comments&annotation=${id}`
  const availableSpaces =
    spaces.data?.areas.filter((area) => !area.archived) ?? []
  return (
    <div className="review-feedback">
      <section className="space-y-2" aria-label="Design spaces">
        <div className="flex items-center justify-between gap-2">
          <h2>Spaces</h2>
          {canEdit && spaces.isSuccess && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                setSpaceDraft({
                  expected: areaIds,
                  selected: areaIds.filter((id) =>
                    availableSpaces.some((area) => area.id === id),
                  ),
                })
              }
            >
              Assign spaces
            </Button>
          )}
        </div>
        {spaces.isError ? (
          <p className="review-muted">
            Spaces unavailable.{' '}
            <button className="underline" onClick={() => void spaces.refetch()}>
              Retry
            </button>
          </p>
        ) : areaIds.length && spaces.isSuccess ? (
          <ul className="space-y-1">
            {spaces.data.areas
              .filter((area) => areaIds.includes(area.id))
              .map((area) => (
                <li key={area.id}>
                  <Link
                    className="underline"
                    to={`${requirementsUrl(projectId)}?space=${area.id}${area.archived ? '&show=retired' : ''}`}
                  >
                    {area.path}
                    {area.archived ? ' (archived)' : ''}
                  </Link>
                </li>
              ))}
          </ul>
        ) : (
          <p className="review-muted">
            {spaces.isLoading ? 'Loading spaces…' : 'No spaces assigned.'}
          </p>
        )}
      </section>

      <section
        className="space-y-2"
        aria-label={`Requirements for V${sequence}`}
      >
        <h2>
          V{sequence} · {verified} of {active.length} active requirements
          verified
        </h2>
        {!rows.length && (
          <p className="review-muted">
            No requirements apply to this design. Assign a space or link a
            requirement from the Brief.
          </p>
        )}
        {rows.map((row) => {
          const { context, result } = row
          const link = `${requirementsUrl(projectId)}?requirement=${row.id}${context.areas.length ? `&space=${context.areas[0].id}` : ''}`
          return (
            <article
              className="review-feedback-card"
              key={row.id}
              ref={row.id === requestedRequirement ? requestedCard : undefined}
              aria-current={
                row.id === requestedRequirement ? 'true' : undefined
              }
            >
              <div>
                <Link to={link} className="font-medium underline">
                  {context.code} · {context.title}
                </Link>
                <p className="review-muted">
                  {context.areas.map((area) => area.path).join(' · ') ||
                    'Whole project'}
                </p>
              </div>
              <p className="text-xs font-medium">
                {result?.needsRecheck
                  ? 'Recheck needed'
                  : result
                    ? checkLabels[result.status]
                    : context.status === 'draft'
                      ? 'Draft requirement'
                      : 'Not checked'}
              </p>
              {(context.brief ||
                context.check ||
                result?.note ||
                result?.annotationId) && (
                <details open={row.id === requestedRequirement}>
                  <summary className="min-h-10 cursor-pointer py-2 text-xs font-medium text-[var(--muted)]">
                    Check and evidence
                  </summary>
                  <div className="space-y-2 text-sm">
                    {context.brief ? (
                      <Link
                        to={`${briefUrl(projectId)}?step=agreement&revision=${context.brief.revisionId}`}
                        className="text-xs underline"
                      >
                        Agreed brief V{context.brief.number}
                        {context.brief.changed ? ' · Requirement changed' : ''}
                      </Link>
                    ) : (
                      <p className="review-muted">
                        No agreed brief item linked
                      </p>
                    )}
                    <p>
                      {context.check
                        ? `Check: ${context.check}`
                        : 'No check specified.'}
                    </p>
                    {result?.note && (
                      <p className="review-feedback-body">{result.note}</p>
                    )}
                    {result?.annotationId && (
                      <Link
                        className="text-xs underline"
                        to={evidence(result.annotationId)}
                      >
                        Open evidence markup
                      </Link>
                    )}
                  </div>
                </details>
              )}
              {canAssess && context.status === 'active' && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setSelected(row)}
                >
                  {result ? 'Record another check' : 'Record check'}
                </Button>
              )}
            </article>
          )
        })}
      </section>

      {history.length > 0 && (
        <details className="space-y-2">
          <summary className="cursor-pointer font-medium">
            Check history for V{sequence}
          </summary>
          {history.map((entry) => (
            <article className="review-feedback-card" key={entry.id + entry.at}>
              <p className="font-medium">
                {entry.context.code} · {entry.context.title}
              </p>
              <p className="review-muted">
                {checkLabels[entry.status]} ·{' '}
                {absolute(entry.at)}
              </p>
              <p className="review-muted">
                {entry.context.areas.map((area) => area.path).join(' · ') ||
                  'Whole project'}
              </p>
              {entry.context.check && <p>Check: {entry.context.check}</p>}
              {entry.note && (
                <p className="review-feedback-body">{entry.note}</p>
              )}
              {entry.annotationId && (
                <Link
                  className="text-xs underline"
                  to={evidence(entry.annotationId)}
                >
                  Open evidence markup
                </Link>
              )}
            </article>
          ))}
        </details>
      )}

      <Dialog
        open={spaceDraft !== null}
        onOpenChange={(open) => {
          if (!open && !saveSpaces.isPending) setSpaceDraft(null)
        }}
      >
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Assign design spaces</DialogTitle>
            <DialogDescription>
              Choose the spaces or zones this design covers. Requirements from parent
              spaces also apply.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <div className="max-h-[50dvh] overflow-auto">
              {!availableSpaces.length && (
                <Link to={requirementsUrl(projectId)} className="underline">
                  Add a space in the Brief
                </Link>
              )}
              {availableSpaces.map((area) => (
                <label
                  key={area.id}
                  className="flex min-h-10 items-center gap-3 text-sm"
                >
                  <input
                    type="checkbox"
                    checked={spaceDraft?.selected.includes(area.id) ?? false}
                    disabled={saveSpaces.isPending}
                    onChange={(event) => {
                      const checked = event.target.checked
                      setSpaceDraft(
                        (draft) =>
                          draft && {
                            ...draft,
                            selected: checked
                              ? [...draft.selected, area.id]
                              : draft.selected.filter((id) => id !== area.id),
                          },
                      )
                    }}
                  />
                  {area.path}
                </label>
              ))}
            </div>
          </DialogBody>
          <DialogFooter>
            <Button
              data-modal-cancel
              variant="secondary"
              disabled={saveSpaces.isPending}
              onClick={() => setSpaceDraft(null)}
            >
              Cancel
            </Button>
            <Button
              data-modal-primary
              disabled={saveSpaces.isPending}
              onClick={() => {
                if (spaceDraft) saveSpaces.mutate(spaceDraft)
              }}
            >
              Save spaces
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {selected && (
        <RecordCheck
          key={selected.id}
          row={selected}
          projectId={projectId}
          versionId={versionId}
          sequence={sequence}
          close={() => setSelected(null)}
        />
      )}
    </div>
  )
}

function RecordCheck({
  row,
  projectId,
  versionId,
  sequence,
  close,
}: {
  row: ChecklistRow
  projectId: string
  versionId: string
  sequence: number
  close: () => void
}) {
  const queryClient = useQueryClient()
  const [status, setStatus] = useState<AssessmentStatus | ''>('')
  const [note, setNote] = useState('')
  const [pin, setPin] = useState('')
  const annotations = useAnnotationsForVersion(versionId)
  const numbers = computeNumbering(annotations.data)
  const marks = (annotations.data ?? []).filter(
    (mark) => mark.version_file_id && mark.status !== 'archived',
  )
  const record = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('record_design_requirement_check', {
        p_version_id: versionId,
        p_requirement_id: row.id,
        p_expected_context: row.token,
        p_expected_assessed_at: row.result?.at ?? null,
        p_status: status,
        p_note: note.trim() || null,
        p_annotation_id: pin || null,
      })
      if (error) throw error
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['design-requirement-checklist', versionId],
        }),
        queryClient.invalidateQueries({
          queryKey: ['space-design-coverage', projectId],
        }),
        queryClient.invalidateQueries({ queryKey: ['requirements'] }),
        queryClient.invalidateQueries({
          queryKey: qk.requirementAssessments(row.id),
        }),
        queryClient.invalidateQueries({
          queryKey: qk.assessmentsForVersion(versionId),
        }),
        queryClient.invalidateQueries({
          queryKey: qk.releaseReadinessForVersion(versionId),
        }),
      ])
      toast.success('Check recorded')
      close()
    },
    onError: (error) => toast.error(humanizeError(error)),
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !record.isPending) close()
      }}
    >
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>
            Check {row.context.code} on V{sequence}
          </DialogTitle>
          <DialogDescription>
            {row.context.title}
            {row.context.check && `. Check: ${row.context.check}`}
          </DialogDescription>
        </DialogHeader>
        <form
          className="modal-form"

          onSubmit={(event) => {
            event.preventDefault()
            if (status) record.mutate()
          }}
        >
          <DialogBody className="space-y-3">
            <label className="block text-sm">
              Result
              <select
                className="auth-field mt-1 w-full"
                aria-label="Result"
                required
                value={status}
                onChange={(event) =>
                  setStatus(event.target.value as AssessmentStatus | '')
                }
              >
                <option value="">Choose a result</option>
                {(Object.entries(checkLabels) as [AssessmentStatus, string][]).map(
                  ([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ),
                )}
              </select>
            </label>
            <label className="block text-sm">
              Evidence markup (optional)
              <select
                className="auth-field mt-1 w-full"
                aria-label="Evidence markup (optional)"
                value={pin}
                onChange={(event) => setPin(event.target.value)}
              >
                <option value="">No markup</option>
                {marks.map((mark) => (
                  <option key={mark.id} value={mark.id}>
                    Markup #{numbers.numberFor(mark.id)}
                    {mark.page_number ? ` · Page ${mark.page_number}` : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              Note (optional)
              <textarea
                className="auth-field mt-1 w-full"
                aria-label="Note (optional)"
                maxLength={4000}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
          </DialogBody>
          <DialogFooter>
            <Button
              data-modal-cancel
              type="button"
              variant="secondary"
              disabled={record.isPending}
              onClick={close}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!status || record.isPending}>
              Save check
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
