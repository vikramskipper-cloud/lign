import { useConfirm } from '@/ui/dialog'
import RequirementBaselinePanel from './RequirementBaselinePanel'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogBody,
  DialogFooter,
  DialogHeader,
  DialogCloseFooter,
} from '@/ui/dialog'
import { useRequirement } from '@/features/requirements/queries'
import { useEditRequirement } from '@/features/requirements/mutations'
import { RequirementApplicabilityEditor } from '@/features/requirements/RequirementApplicabilityEditor'
import { RequirementDiscussionsPanel } from '@/features/requirements/RequirementDiscussionsPanel'
import { requirementExamples } from '@/features/briefs/requirementExamples'
import { useProjectBrief } from '@/features/briefs/queries'
import { useRequirementAreas, type Area } from '@/features/areas/queries'
import { supabase } from '@/lib/supabase'
import type { CapabilityMap } from '@/types/capabilities'
import type { RequirementDetail } from '@/features/requirements/queries'
import {
  briefUrl,
  splitRequirementCheck,
  withRequirementCheck,
  statusLabel,
  type SpaceRequirement,
} from './model'
interface Props {
  row: SpaceRequirement | null
  projectId: string
  workspaceId: string
  areas: Area[]
  caps: CapabilityMap
  close: () => void
  run: <T>(action: () => Promise<T>) => Promise<T | undefined>
  busy: boolean
  retire: (id: string) => Promise<void>
  actionError?: string
  initialSection?: string
}
export default function RequirementDrawer(props: Props) {
  if (!props.row) return null
  return <RequirementLoader key={props.row.id} {...props} row={props.row} />
}
function RequirementLoader(props: Props & { row: SpaceRequirement }) {
  const detail = useRequirement(props.row.id),
    [fresh, setFresh] = useState(false)
  useEffect(() => {
    if (detail.isSuccess && !detail.isFetching) setFresh(true)
  }, [detail.isSuccess, detail.isFetching])
  if (
    fresh &&
    detail.data &&
    detail.data.requirement.project_id === props.projectId
  )
    return <DrawerForm {...props} detail={detail.data} row={props.row} />
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.close()
      }}
    >
      <DialogContent
        size="md"
        placement="drawer"
        className="lign-warm requirements-drawer"
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Requirement details</DialogTitle>
          <DialogDescription>
            {detail.isError
              ? 'Could not load this requirement.'
              : detail.isLoading || detail.isFetching
                ? 'Loading requirement…'
                : 'Requirement unavailable in this project.'}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {detail.isError && (
            <button onClick={() => void detail.refetch()}>Retry</button>
          )}
        </DialogBody>
        <DialogCloseFooter />
      </DialogContent>
    </Dialog>
  )
}
function DrawerForm({
  row,
  detail,
  projectId,
  workspaceId,
  areas,
  caps,
  close,
  run,
  busy,
  retire,
  actionError,
  initialSection,
}: Props & { row: SpaceRequirement; detail: RequirementDetail }) {
  const confirmAction = useConfirm()

  const r = detail.requirement,
    areaQuery = useRequirementAreas(r.id),
    brief = useProjectBrief(projectId),
    edit = useEditRequirement(workspaceId, projectId)
  const [title, setTitle] = useState(r.title),
    [check, setCheck] = useState(splitRequirementCheck(r.description).check),
    [status, setStatus] = useState<'draft' | 'active'>(
      r.status === 'active' ? 'active' : 'draft',
    ),
    [spaces, setSpaces] = useState(row.areas.map((a) => a.id)),
    [error, setError] = useState('')
  const active = ['draft', 'active'].includes(r.status),
    canEdit = Boolean(caps['requirement.edit']) && active,
    canSpaces = canEdit && areaQuery.data?.canEdit === true
  const dirty =
    canEdit &&
    (title !== r.title ||
      check !== splitRequirementCheck(r.description).check ||
      status !== r.status ||
      (canSpaces &&
        [...spaces].sort().join() !==
          [
            ...(areaQuery.data?.areas.map((a) => a.id) ??
              row.areas.map((a) => a.id)),
          ]
            .sort()
            .join()))
  const finish = close
  const save = async () => {
    if (!title.trim()) {
      setError('Add requirement text.')
      return
    }
    setError('')
    const result = await run(async () => {
      await edit.mutateAsync({
        requirementId: r.id,
        title: title.trim(),
        description: withRequirementCheck(r.description, check),
        status,
      })
      if (canSpaces) {
        const changed = await supabase.rpc('set_requirement_areas', {
          p_requirement_id: r.id,
          p_area_ids: spaces,
        })
        if (changed.error) throw changed.error
      }
      return true
    })
    if (result) close()
  }
  const checks = requirementExamples(brief.data?.brief?.document.disciplines ?? brief.data?.organizationDisciplines)
  const source = /^Brief revision (\d+) · item (.+)$/.exec(r.source_ref ?? ''),
    revision = brief.data?.revisions.find(
      (v) => v.number === Number(source?.[1]),
    ),
    item = revision?.document.items.find((i) => i.id === source?.[2])
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) finish()
      }}
    >
      <DialogContent
        size="md"
        placement="drawer"
        className="lign-warm requirements-drawer"
        dirty={dirty || undefined}
        onOpenAutoFocus={(e) => {
          if (initialSection) {
            e.preventDefault()
            requestAnimationFrame(() => {
              const section = document.getElementById(
                initialSection === 'space'
                  ? 'requirement-space-assignment'
                  : 'requirement-design-applicability',
              )
              section?.scrollIntoView({ block: 'start' })
              section?.querySelector<HTMLElement>('input,button')?.focus()
            })
          }
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          requestAnimationFrame(() =>
            (
              document.getElementById('requirement-row-' + r.id) ??
              document.getElementById('quick-requirement') ??
              document.querySelector<HTMLButtonElement>(
                '.requirements-tree-name[aria-current=true]',
              )
            )?.focus(),
          )
        }}
      >
        <DialogHeader>
          <DialogTitle>Requirement details</DialogTitle>
          <DialogDescription>
            {r.code} · {statusLabel(r.status)}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="requirements-drawer-fields">
            <label htmlFor="requirement-text">Requirement text</label>
            <textarea
              id="requirement-text"
              autoFocus
              value={title}
              maxLength={500}
              disabled={!canEdit || busy}
              onChange={(e) => setTitle(e.target.value)}
            />
            <label htmlFor="requirement-check">How will this be checked?</label>
            <textarea
              id="requirement-check"
              value={check}
              aria-describedby={canEdit ? 'requirement-check-help' : undefined}
              maxLength={3000}
              disabled={!canEdit || busy}
              onChange={(e) => setCheck(e.target.value)}
            />
            {canEdit && (
              <div id="requirement-check-help" className="requirements-muted">
                <p>Name the drawing, measurement, inspection or approval that will verify this requirement.</p>
                {checks.length > 0 && (
                  <details>
                    <summary>Check examples</summary>
                    <ul className="list-disc pl-5">
                      {checks.map(({ id, label, check: example }) => <li key={id}>{label}: {example}</li>)}
                    </ul>
                  </details>
                )}
              </div>
            )}
            <label htmlFor="requirement-status">Status</label>
            {active ? (
              <select
                id="requirement-status"
                value={status}
                disabled={!canEdit || busy}
                onChange={(e) => setStatus(e.target.value as 'draft' | 'active')}
              >
                <option value="draft">Draft</option>
                <option value="active">Active</option>
              </select>
            ) : (
              <p id="requirement-status">Retired</p>
            )}
            <fieldset id="requirement-space-assignment">
              <legend>Space</legend>
              {areaQuery.isLoading ? (
                <p>Loading assignments…</p>
              ) : areaQuery.isError ? (
                <p role="alert">
                  Could not load assignments.{' '}
                  <button onClick={() => void areaQuery.refetch()}>Retry</button>
                </p>
              ) : r.parent_requirement_id ? (
                <Link
                  className="requirements-link"
                  to={`/workspace/${workspaceId}/project/${projectId}/requirement/${r.parent_requirement_id}`}
                >
                  Parent requirement’s spaces
                </Link>
              ) : (
                <>
                  <label>
                    <input
                      type="checkbox"
                      checked={!spaces.length}
                      disabled={!canSpaces || busy}
                      onChange={() => setSpaces([])}
                    />
                    Whole project
                  </label>
                  {areas
                    .filter((a) => !a.archived || spaces.includes(a.id))
                    .map((a) => (
                      <label key={a.id}>
                        <input
                          type="checkbox"
                          checked={spaces.includes(a.id)}
                          disabled={!canSpaces || busy || a.archived}
                          onChange={(e) =>
                            setSpaces(
                              e.target.checked
                                ? [...spaces, a.id]
                                : spaces.filter((id) => id !== a.id),
                            )
                          }
                        />
                        {a.path}
                      </label>
                    ))}
                </>
              )}
            </fieldset>
            <section id="requirement-design-applicability">
              <h3>Applies to designs</h3>
              {r.parent_requirement_id ? (
                <Link
                  className="requirements-link"
                  to={`/workspace/${workspaceId}/project/${projectId}/requirement/${r.parent_requirement_id}?tab=applicability`}
                >
                  Parent requirement’s design applicability
                </Link>
              ) : (
                <RequirementApplicabilityEditor
                  workspaceId={workspaceId}
                  projectId={projectId}
                  requirementId={r.id}
                  parentRequirementId={null}
                  currentAssetIds={detail.applicability_summary.asset_ids}
                  canEdit={canEdit && !busy}
                />
              )}
            </section>
            <RequirementBaselinePanel
              projectId={projectId}
              requirementId={r.id}
              root={!r.parent_requirement_id}
              brief={brief.data}
              busy={busy || dirty}
              onApplied={close}
              run={run}
            />
            <section>
              <h3>Linked brief question</h3>
              {item && revision ? (
                <Link
                  className="requirements-link"
                  to={
                    briefUrl(projectId) + `?revision=${revision.id}&step=agreement`
                  }
                >
                  Brief item: {item.title} · revision {revision.number}
                </Link>
              ) : (
                <p className="requirements-muted">No linked question.</p>
              )}
            </section>
            {r.source_ref && !source && (
              <p className="requirements-muted">Source: {r.source_ref}</p>
            )}
            <section>
              <h3>Comments</h3>
              <RequirementDiscussionsPanel
                workspaceId={workspaceId}
                requirementId={r.id}
                canComment={Boolean(caps['comment.create'])}
              />
            </section>
            {actionError && (
              <p role="alert" className="requirements-error">
                {actionError}
              </p>
            )}
            {error && (
              <p role="alert" className="requirements-error">
                {error}
              </p>
            )}
          </div>
        </DialogBody>
        <DialogFooter>
          <button data-modal-cancel disabled={busy} onClick={finish}>
            Cancel
          </button>
          {caps['requirement.archive'] && active && (
            <button
              data-modal-primary
              className="requirements-link"
              disabled={busy}
              onClick={async () => {
                if (
                  dirty &&
                  !(await confirmAction({
                    title: 'Discard changes and retire this requirement?',
                    description: 'Unsaved edits will be lost.',
                    confirmLabel: 'Discard changes',
                    tone: 'danger',
                  }))
                )
                  return
                await retire(r.id)
              }}
            >
              Retire
            </button>
          )}
          {canEdit && (
            <button
              className="requirements-primary"
              disabled={busy || !dirty || areaQuery.isError || areaQuery.isLoading}
              onClick={() => void save()}
            >
              Save changes
            </button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
