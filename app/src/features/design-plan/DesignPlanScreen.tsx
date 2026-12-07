import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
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
import { useProjectPage } from '@/features/projects/projectPageContext'
import { useAssets } from '@/features/designs/queries'
import { humanizeError } from '@/features/shared/errors'
import { supabase } from '@/lib/supabase'
import {
  deliverableStatusLabels,
  designPlanTally,
  designSignoffLabels,
  type DeliverableRow,
  type DesignPlan,
  type DrawingRef,
  type SignoffPackage,
  type WorkProgress,
} from './model'
import { useDesignPlan } from './queries'

const surface = 'space-y-3 rounded-xl border border-[var(--line)] bg-white p-4'
const field = 'auth-field mt-1 w-full'

export function Component() {
  const { project, milestones } = useProjectPage()
  const plan = useDesignPlan(project.id)
  const [params, setParams] = useSearchParams()
  const base = `/workspace/${project.workspace_id}/project/${project.id}`
  const [editing, setEditing] = useState<DeliverableRow | null>(null)
  const [packageOpen, setPackageOpen] = useState(false)
  if (plan.isLoading)
    return (
      <p className="p-6" role="status">
        Loading design deliverables…
      </p>
    )
  if (plan.isError)
    return (
      <p className="p-6" role="alert">
        Could not load design deliverables.{' '}
        <button className="underline" onClick={() => void plan.refetch()}>
          Retry
        </button>
      </p>
    )
  if (!plan.data)
    return (
      <p className="p-6">
        The design deliverables register is available to the project design team
        and client approvers.
      </p>
    )
  const issued = milestones.data?.issued
  const deliveryTotal = milestones.data?.planTally?.total
  const data = plan.data
  const focused = data.packages.find(
    (item) => item.id === params.get('package'),
  )
  const removed = data.rows.filter((row) => row.status === 'removed')
  const active = data.rows.filter((row) => row.status !== 'removed')
  const completed = designPlanTally(data.rows)
  const client = designPlanTally(
    data.rows.filter((row) => row.scope.signoff === 'client'),
  )
  if (focused)
    return (
      <div className="lign-warm mx-auto max-w-4xl space-y-4 p-5 md:p-7">
        <Link className="auth-link" to={base + '/design-plan'}>
          Back to design deliverables
        </Link>
        <PackageDetail
          key={focused.id}
          item={focused}
          canCancel={data.canCancel}
          projectId={project.id}
          base={base}
        />
      </div>
    )
  return (
    <div className="lign-warm mx-auto max-w-5xl space-y-4 p-5 md:p-7">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="auth-display text-3xl">Design deliverables</h1>
          {data.agreed && (
            <p className="mt-2 text-sm">
              {client.signedOff} of {client.total} client deliverables signed
              off
              {data.team &&
                ` · ${completed.signedOff} of ${completed.total} total signed off`}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {data.team && (
            <Button asChild variant="secondary">
              <Link to={base + '/proposal'}>
                {data.agreed ? 'Manage proposal scope' : 'Open the proposal'}
              </Link>
            </Button>
          )}
          {data.canSend &&
            data.rows.some(
              (row) => row.scope.signoff === 'client' && row.status === 'ready',
            ) && (
              <Button onClick={() => setPackageOpen(true)}>
                Send sign-off package
              </Button>
            )}
        </div>
      </header>
      {!data.agreed ? (
        <p className={surface}>
          The deliverable list will appear here when a proposal with planned
          deliverables is accepted.
        </p>
      ) : (
        <>
          <div
            className="flex flex-wrap gap-x-5 gap-y-2 text-sm"
            aria-label="Deliverable tally"
          >
            <span>{completed.missing} not added</span>
            <span>{completed.inProgress} in progress</span>
            <span>{completed.waiting} waiting for client</span>
            {issued != null && deliveryTotal != null && <span>{issued} of {deliveryTotal} issued</span>}
          </div>
          {active.length ? (
            active.map((row) => (
              <DeliverableCard
                key={row.id}
                row={row}
                base={base}
                team={data.team}
                onEdit={data.canEdit ? () => setEditing(row) : undefined}
              />
            ))
          ) : (
            <p className={surface}>
              There are no agreed deliverables in this view.
            </p>
          )}
        </>
      )}
      {data.packages.length > 0 && (
        <section className={surface}>
          <h2 className="font-semibold">Sign-off packages</h2>
          {data.packages.map((item) => (
            <Link
              key={item.id}
              to={`?package=${item.id}`}
              className="flex min-h-10 flex-wrap items-center justify-between gap-2 border-t border-[var(--paper-2)] py-2 text-sm"
            >
              <span className="font-medium underline">{item.title}</span>
              <span>
                {packageLabels[item.state]} · {item.approver}
              </span>
            </Link>
          ))}
        </section>
      )}
      {removed.length > 0 && (
        <details className={surface}>
          <summary className="cursor-pointer">
            Removed by agreed change · {removed.length}
          </summary>
          {removed.map((row) => (
            <div key={row.id} className="space-y-1 text-sm">
              <p className="font-medium">{row.scope.title}</p>
              <p>{row.scope.description}</p>
            </div>
          ))}
        </details>
      )}
      {editing && (
        <EditWork
          row={editing}
          projectId={project.id}
          people={data.people}
          close={() => setEditing(null)}
        />
      )}
      {packageOpen && (
        <NewPackage
          data={data}
          projectId={project.id}
          close={() => setPackageOpen(false)}
          onSent={(id) => {
            setPackageOpen(false)
            setParams({ package: id })
          }}
        />
      )}
    </div>
  )
}

const packageLabels: Record<SignoffPackage['state'], string> = {
  waiting: 'Awaiting client sign-off',
  approved: 'Client approved',
  rejected: 'Changes requested',
  cancelled: 'Withdrawn',
  outdated: 'Outdated',
}

function DrawingLink({ drawing, base }: { drawing: DrawingRef; base: string }) {
  return (
    <Link
      className="auth-link inline-flex min-h-10 items-center text-sm"
      to={`${base}/asset/${drawing.assetId}${drawing.versionId ? `/v/${drawing.versionId}` : ''}`}
    >
      {drawing.name}
      {drawing.sequence ? ` · V${drawing.sequence}` : ''}
    </Link>
  )
}

function DeliverableCard({
  row,
  base,
  team,
  onEdit,
}: {
  row: DeliverableRow
  base: string
  team: boolean
  onEdit?: () => void
}) {
  const next =
    row.status === 'waiting'
      ? 'Client approver'
      : row.status === 'internal_review' || row.status === 'ready'
        ? 'Project leadership'
        : row.status === 'consultant_review'
          ? 'Consultant reviewer'
          : !['signed_off', 'removed'].includes(row.status)
            ? (row.owner ?? 'Design team')
            : null
  return (
    <article className={surface}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">{row.scope.title}</h2>
          <p className="text-xs text-[var(--muted)]">
            {designSignoffLabels[row.scope.signoff]} ·{' '}
            {deliverableStatusLabels[row.status]}
          </p>
        </div>
        {onEdit && (
          <Button variant="secondary" size="sm" onClick={onEdit}>
            Edit work
          </Button>
        )}
      </div>
      {row.scope.description && (
        <p className="whitespace-pre-wrap text-sm">{row.scope.description}</p>
      )}
      {Boolean(row.scope.spaces?.length) && (
        <p className="text-sm">
          {row.scope.spaces?.map((area) => area.path).join(' · ')}
        </p>
      )}
      {Boolean(row.scope.requirements?.length) && (
        <details className="text-sm">
          <summary className="cursor-pointer">
            Requirements · {row.scope.requirements?.length}
          </summary>
          <ul className="mt-2 space-y-1">
            {row.scope.requirements?.map((req) => (
              <li key={req.id}>
                {req.code} · {req.title}
              </li>
            ))}
          </ul>
        </details>
      )}
      {next && team && (
        <p className="text-sm">
          Next with {next}
          {row.dueOn ? ` · Due ${row.dueOn}` : ''}
        </p>
      )}
      {team && row.blockedReason && (
        <p className="text-sm text-[var(--violet-text)]">{row.blockedReason}</p>
      )}
      {row.designs.length > 0 ? (
        <ul className="flex flex-wrap gap-x-4">
          {row.designs.map((drawing) => (
            <li key={drawing.assetId}>
              <DrawingLink drawing={drawing} base={base} />
            </li>
          ))}
        </ul>
      ) : (
        team && (
          <p className="text-xs text-[var(--muted)]">
            No drawings linked.{' '}
            <Link className="auth-link" to={base + '/designs'}>
              Open designs
            </Link>
          </p>
        )
      )}
    </article>
  )
}

function usePlanMutation(projectId: string, success: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      name,
      args,
    }: {
      name: string
      args: Record<string, unknown>
    }) => {
      const { data, error } = await supabase.rpc(name, args)
      if (error) throw error
      return data
    },
    onSuccess: async () => {
      toast.success(success)
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['project-design-plan', projectId],
        }),
        queryClient.invalidateQueries({ queryKey: ['project-milestones'] }),
        queryClient.invalidateQueries({ queryKey: ['overview-project'] }),
        queryClient.invalidateQueries({ queryKey: ['overview-hub'] }),
        queryClient.invalidateQueries({ queryKey: ['approvals'] }),
      ])
    },
    onError: (error) => toast.error(humanizeError(error)),
  })
}

function EditWork({
  row,
  projectId,
  people,
  close,
}: {
  row: DeliverableRow
  projectId: string
  people: DesignPlan['people']
  close: () => void
}) {
  const assets = useAssets(projectId, {
    collection: null,
    discipline: null,
    search: '',
  })
  const [owner, setOwner] = useState(row.ownerId ?? '')
  const [due, setDue] = useState(row.dueOn ?? '')
  const [progress, setProgress] = useState<WorkProgress>(
    row.progress ?? 'planned',
  )
  const [blocker, setBlocker] = useState(row.blockedReason ?? '')
  const [selected, setSelected] = useState(
    row.designs.map((drawing) => drawing.assetId),
  )
  const save = usePlanMutation(projectId, 'Deliverable updated')
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) close()
      }}
    >
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Edit {row.scope.title}</DialogTitle>
          <DialogDescription>
            Update ownership, progress and drawings for this agreed deliverable.
          </DialogDescription>
        </DialogHeader>
        <form
          className="modal-form"

          onSubmit={(event) => {
            event.preventDefault()
            save.mutate(
              {
                name: 'update_planned_design_work',
                args: {
                  p_project_id: projectId,
                  p_deliverable_id: row.id,
                  p_expected_version: row.version,
                  p_owner_id: owner || null,
                  p_due_on: due || null,
                  p_progress: progress,
                  p_blocked_reason: blocker,
                  p_asset_ids: selected,
                },
              },
              { onSuccess: close },
            )
          }}
        >
          <DialogBody className="space-y-3">
            <label className="block text-sm">
              Owner
              <select
                aria-label="Owner"
                className={field}
                value={owner}
                onChange={(event) => setOwner(event.target.value)}
              >
                <option value="">Unassigned</option>
                {people
                  .filter((person) => person.role !== 'approver')
                  .map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.name}
                    </option>
                  ))}
              </select>
            </label>
            <label className="block text-sm">
              Target date
              <input
                type="date"
                className={field}
                value={due}
                onChange={(event) => setDue(event.target.value)}
              />
            </label>
            <label className="block text-sm">
              Work status
              <select
                aria-label="Work status"
                className={field}
                value={progress}
                onChange={(event) =>
                  setProgress(event.target.value as WorkProgress)
                }
              >
                <option value="planned">Planned</option>
                <option value="in_progress">In progress</option>
                <option value="blocked">Blocked</option>
              </select>
            </label>
            {progress === 'blocked' && (
              <label className="block text-sm">
                Blocker
                <textarea
                  className={field}
                  aria-label="Blocker"
                  value={blocker}
                  required
                  maxLength={2000}
                  onChange={(event) => setBlocker(event.target.value)}
                />
              </label>
            )}
            <fieldset className="max-h-48 overflow-y-auto rounded-md border border-[var(--line)] p-2">
              <legend className="text-sm">Link designs</legend>
              {assets.isLoading && <p role="status">Loading designs…</p>}
              {assets.isError && (
                <p role="alert">
                  Could not load designs.{' '}
                  <button
                    type="button"
                    className="underline"
                    onClick={() => void assets.refetch()}
                  >
                    Retry
                  </button>
                </p>
              )}
              {assets.data?.map((asset) => (
                <label
                  key={asset.id}
                  className="flex min-h-10 items-center gap-2 text-sm"
                >
                  <input
                    type="checkbox"
                    checked={selected.includes(asset.id)}
                    onChange={(event) =>
                      setSelected(
                        event.target.checked
                          ? [...selected, asset.id]
                          : selected.filter((id) => id !== asset.id),
                      )
                    }
                  />
                  {asset.name}
                </label>
              ))}
              {assets.isSuccess && !assets.data.length && (
                <p className="text-sm">Create a drawing in Design first.</p>
              )}
            </fieldset>
          </DialogBody>
          <DialogFooter>
            <Button
              data-modal-cancel
              type="button"
              variant="secondary"
              onClick={close}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending || !assets.isSuccess}>
              Save work
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function NewPackage({
  data,
  projectId,
  close,
  onSent,
}: {
  data: DesignPlan
  projectId: string
  close: () => void
  onSent: (id: string) => void
}) {
  const approvers = data.people.filter((person) => person.role === 'approver')
  const ready = data.rows.filter(
    (row) => row.scope.signoff === 'client' && row.status === 'ready',
  )
  const [title, setTitle] = useState('')
  const [recipient, setRecipient] = useState(
    approvers.length === 1 ? approvers[0].id : '',
  )
  const [selected, setSelected] = useState<string[]>([])
  const send = usePlanMutation(projectId, 'Sign-off package sent')
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !send.isPending) close()
      }}
    >
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Send a sign-off package</DialogTitle>
          <DialogDescription>
            The client makes one decision for the drawing revisions listed below.
          </DialogDescription>
        </DialogHeader>
        <form
          className="modal-form"

          onSubmit={(event) => {
            event.preventDefault()
            send.mutate(
              {
                name: 'send_design_signoff_package',
                args: {
                  p_project_id: projectId,
                  p_title: title,
                  p_deliverable_ids: selected,
                  p_approver_id: recipient,
                  p_expected: Object.fromEntries(
                    ready
                      .filter((row) => selected.includes(row.id))
                      .map((row) => [
                        row.id,
                        {
                          editVersion: row.version,
                          versions: Object.fromEntries(
                            row.designs.map((drawing) => [
                              drawing.assetId,
                              drawing.versionId,
                            ]),
                          ),
                        },
                      ]),
                  ),
                },
              },
              { onSuccess: (id) => onSent(id as string) },
            )
          }}
        >
          <DialogBody className="space-y-3">
            <label className="block text-sm">
              Package name
              <input
                required
                maxLength={200}
                className={field}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
            <label className="block text-sm">
              Client approver
              <select
                aria-label="Client approver"
                required
                className={field}
                value={recipient}
                onChange={(event) => setRecipient(event.target.value)}
              >
                <option value="">Choose a client approver</option>
                {approvers.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </select>
            </label>
            <fieldset className="max-h-60 space-y-2 overflow-auto">
              <legend className="font-medium">Ready deliverables</legend>
              {ready.map((row) => (
                <label
                  key={row.id}
                  className="flex min-h-10 items-start gap-2 rounded-md border border-[var(--line)] p-2 text-sm"
                >
                  <input
                    type="checkbox"
                    checked={selected.includes(row.id)}
                    onChange={(event) =>
                      setSelected(
                        event.target.checked
                          ? [...selected, row.id]
                          : selected.filter((id) => id !== row.id),
                      )
                    }
                  />
                  <span>
                    {row.scope.title}
                    <small className="block text-[var(--muted)]">
                      {row.designs
                        .map((drawing) => `${drawing.name} · V${drawing.sequence}`)
                        .join(', ')}
                    </small>
                  </span>
                </label>
              ))}
            </fieldset>
          </DialogBody>
          <DialogFooter>
            <Button
              data-modal-cancel
              type="button"
              variant="secondary"
              onClick={close}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                send.isPending ||
                !selected.length ||
                selected.length > 30 ||
                !recipient ||
                !title.trim()
              }
            >
              Send package
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function PackageDetail({
  item,
  base,
  projectId,
  canCancel,
}: {
  item: SignoffPackage
  base: string
  projectId: string
  canCancel: boolean
}) {
  const [choice, setChoice] = useState<
    'approved' | 'rejected' | 'cancelled' | null
  >(null)
  const [note, setNote] = useState('')
  const action = usePlanMutation(projectId, 'Package decision recorded')
  const label =
    choice === 'approved'
      ? 'Approve package'
      : choice === 'rejected'
        ? 'Request changes'
        : 'Withdraw package'
  return (
    <>
      <header>
        <h1 className="auth-display text-3xl">{item.title}</h1>
        <p className="mt-2 text-sm">
          {packageLabels[item.state]} · {item.approver}
        </p>
      </header>
      {item.rows.map((row) => (
        <article className={surface} key={row.id}>
          <h2 className="font-medium">{row.title}</h2>
          {row.drawings.map((drawing) => (
            <DrawingLink key={drawing.assetId} drawing={drawing} base={base} />
          ))}
        </article>
      ))}
      {item.note && <p className={surface}>{item.note}</p>}
      {item.state === 'outdated' && (
        <p className="text-sm">
          The scope or drawing revisions have changed. A new package is required
          for sign-off.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {item.canRespond && (
          <>
            <Button onClick={() => setChoice('approved')}>
              Approve package
            </Button>
            <Button variant="secondary" onClick={() => setChoice('rejected')}>
              Request changes
            </Button>
          </>
        )}
        {canCancel && ['waiting', 'outdated'].includes(item.state) && (
          <Button variant="secondary" onClick={() => setChoice('cancelled')}>
            Withdraw package
          </Button>
        )}
      </div>
      {choice && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !action.isPending) setChoice(null)
          }}
        >
          <DialogContent size="md">
            <DialogHeader>
              <DialogTitle>{label}</DialogTitle>
              <DialogDescription>
                This decision applies to every listed revision in the package.
              </DialogDescription>
            </DialogHeader>
            <DialogBody>
              <label className="block text-sm">
                Decision note
                <textarea
                  aria-label="Decision note"
                  value={note}
                  maxLength={2000}
                  className={field}
                  onChange={(event) => setNote(event.target.value)}
                />
              </label>
            </DialogBody>
            <DialogFooter>
              <Button
                data-modal-cancel
                variant="secondary"
                onClick={() => setChoice(null)}
              >
                Cancel
              </Button>
              <Button
                data-modal-primary
                disabled={action.isPending || note.trim().length < 3}
                onClick={() =>
                  action.mutate(
                    {
                      name: 'decide_design_signoff_package',
                      args: {
                        p_package_id: item.id,
                        p_decision: choice,
                        p_note: note,
                      },
                    },
                    {
                      onSuccess: () => {
                        setChoice(null)
                        setNote('')
                      },
                    },
                  )
                }
              >
                {label}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
