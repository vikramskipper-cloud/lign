import type { AssetVersionRow } from '@/features/design-workspace/queries'
import { useVersionFiles } from '@/features/files/queries'
import * as React from 'react'
import { useNavigate } from 'react-router'
import { useReleaseReadinessForVersion } from '@/features/requirements/queries'
import { useDesignApprovers, type DesignApprover } from './useDesignApprovers'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogBody,
} from '@/ui/dialog'
import { Button } from '@/ui/button'
import { Input } from '@/ui/input'
import { FormRow } from '@/ui/form-row'
import { useCreateApprovalDraft, useSendApprovalRequest } from './mutations'
import type { ApprovalPolicy } from './queries'
import { useProjectCapabilities } from '@/lib/capabilities'

interface Props {
  workspaceId: string
  projectId: string
  designAssetId: string
  version: AssetVersionRow
  open: boolean
  onOpenChange: (open: boolean) => void
}

function displayName(r: DesignApprover): string {
  return (
    r.workspace_member?.profile?.display_name ??
    r.stakeholder?.profile?.display_name ??
    r.stakeholder?.display_name ??
    r.stakeholder?.email ??
    'Unknown'
  )
}

export function CreateApprovalDialog({
  workspaceId,
  projectId,
  designAssetId,
  version,
  open,
  onOpenChange,
}: Props) {
  const versionId = version.id
  const files = useVersionFiles(open ? versionId : undefined)
  const navigate = useNavigate()
  const [title, setTitle] = React.useState('')
  const [description, setDescription] = React.useState('')
  const [selectedWm, setSelectedWm] = React.useState<Set<string>>(new Set())
  const [selectedSh, setSelectedSh] = React.useState<Set<string>>(new Set())
  const [policy, setPolicy] = React.useState<ApprovalPolicy>('unanimous')
  const [quorumMin, setQuorumMin] = React.useState('')
  const [dueAt, setDueAt] = React.useState('')
  const [expiresAt, setExpiresAt] = React.useState('')
  const [sendImmediately, setSendImmediately] = React.useState(true)
  const [vetoMap, setVetoMap] = React.useState<Set<string>>(new Set())
  const [optionalMap, setOptionalMap] = React.useState<Set<string>>(new Set())
  const [error, setError] = React.useState<string | undefined>()

  const raw = useDesignApprovers(projectId, open)
  const caps = useProjectCapabilities(projectId, workspaceId)
  const create = useCreateApprovalDraft()
  const send = useSendApprovalRequest(workspaceId, projectId, versionId)

  const canAssignVeto = Boolean(caps.data?.['approval.veto'])
  const canSend = Boolean(caps.data?.['approval.send'])
  const willSend = canSend && sendImmediately
  const readiness = useReleaseReadinessForVersion(open ? versionId : undefined)
  const criticalChecks =
    (readiness.data?.critical_unassessed_count ?? 0) +
    (readiness.data?.critical_unsatisfied_count ?? 0)

  React.useEffect(() => {
    if (!open) {
      setTitle('')
      setDescription('')
      setSelectedWm(new Set())
      setSelectedSh(new Set())
      setPolicy('unanimous')
      setQuorumMin('')
      setDueAt('')
      setExpiresAt('')
      setSendImmediately(true)
      setVetoMap(new Set())
      setOptionalMap(new Set())
      setError(undefined)
    }
  }, [open])

  const rosterSize = selectedWm.size + selectedSh.size

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (willSend && criticalChecks > 0) {
      setError(
        'Check or resolve outstanding critical requirements before sending.',
      )
      return
    }
    if (rosterSize < 1) {
      setError('At least one approver is required.')
      return
    }
    if (policy === 'quorum' && (!quorumMin || Number(quorumMin) <= 0)) {
      setError('Quorum requires a positive minimum.')
      return
    }
    setError(undefined)

    // Concatenation order: workspace members first, then stakeholders (F-3.1).
    const wmIds = Array.from(selectedWm)
    const shIds = Array.from(selectedSh)
    const all: Array<{ key: string; isWm: boolean }> = [
      ...wmIds.map((id) => ({ key: `wm:${id}`, isWm: true })),
      ...shIds.map((id) => ({ key: `sh:${id}`, isWm: false })),
    ]
    const required = all.map(({ key }) => !optionalMap.has(key))
    const vetoPower = all.map(({ key }) => vetoMap.has(key))
    const sortOrder = all.map((_, i) => i)

    try {
      const id = await create.mutateAsync({
        workspaceId,
        projectId,
        designAssetId,
        versionId,
        policy,
        approverWmIds: wmIds,
        approverShIds: shIds,
        approverRequired: required,
        approverVetoPower: vetoPower,
        approverSortOrder: sortOrder,
        title: title.trim() || null,
        description: description.trim() || null,
        dueAt: dueAt ? new Date(dueAt).toISOString() : null,
        expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
        quorumMin: policy === 'quorum' ? Number(quorumMin) : null,
      })
      if (willSend) {
        await send.mutateAsync(id)
      }
      onOpenChange(false)
      navigate(`/workspace/${workspaceId}/project/${projectId}/approval/${id}`)
    } catch {
      /* toast handled by mutation */
    }
  }

  const toggleRow = (r: DesignApprover) => {
    if (r.workspace_member_id) {
      const next = new Set(selectedWm)
      if (next.has(r.workspace_member_id)) next.delete(r.workspace_member_id)
      else next.add(r.workspace_member_id)
      setSelectedWm(next)
    } else if (r.stakeholder_id) {
      const next = new Set(selectedSh)
      if (next.has(r.stakeholder_id)) next.delete(r.stakeholder_id)
      else next.add(r.stakeholder_id)
      setSelectedSh(next)
    }
  }

  const rowKey = (r: DesignApprover) =>
    r.workspace_member_id
      ? `wm:${r.workspace_member_id}`
      : `sh:${r.stakeholder_id ?? ''}`

  const isSelected = (r: DesignApprover) =>
    r.workspace_member_id
      ? selectedWm.has(r.workspace_member_id)
      : r.stakeholder_id
        ? selectedSh.has(r.stakeholder_id)
        : false

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Request approval for V{version.sequence}</DialogTitle>
          <DialogDescription>
            {version.label && `${version.label}. `}Choose who should approve this
            exact revision.
          </DialogDescription>
        </DialogHeader>
        <form className="modal-form" onSubmit={onSubmit}>
          <DialogBody className="space-y-4">
            {Boolean(files.data?.length) && (
              <ul
                className="modal-list text-sm text-[var(--color-text-muted)]"
                aria-label="Files included in this approval"
              >
                {files.data?.map((file) => (
                  <li className="modal-row" key={file.id}>{file.display_name ?? 'Drawing attachment'}</li>
                ))}
              </ul>
            )}
            <FormRow htmlFor="a-title" label="Title">
              <Input
                id="a-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                autoFocus
                disabled={create.isPending || send.isPending}
                placeholder="Final design approval"
              />
            </FormRow>
            <FormRow htmlFor="a-desc" label="Description">
              <Input
                id="a-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                disabled={create.isPending || send.isPending}
              />
            </FormRow>
            <div className="grid grid-cols-2 gap-3">
              <FormRow label="Policy">
                <select
                  value={policy}
                  onChange={(e) => setPolicy(e.target.value as ApprovalPolicy)}
                  disabled={create.isPending || send.isPending}
                  className="h-9 w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-sm"
                >
                  <option value="unanimous">Unanimous (default)</option>
                  <option value="single">Single</option>
                  <option value="majority">Majority</option>
                  <option value="quorum">Quorum</option>
                  <option value="sequential">Sequential</option>
                </select>
              </FormRow>
              {policy === 'quorum' && (
                <FormRow label="Quorum minimum" required>
                  <Input
                    type="number"
                    value={quorumMin}
                    onChange={(e) => setQuorumMin(e.target.value)}
                    min={1}
                    disabled={create.isPending || send.isPending}
                  />
                </FormRow>
              )}
              <FormRow label="Due date">
                <Input
                  type="datetime-local"
                  value={dueAt}
                  onChange={(e) => setDueAt(e.target.value)}
                  disabled={create.isPending || send.isPending}
                />
              </FormRow>
              <FormRow label="Expires at (hard deadline)">
                <Input
                  type="datetime-local"
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                  disabled={create.isPending || send.isPending}
                />
              </FormRow>
            </div>
            <FormRow label={`Approvers (${rosterSize} selected)`} required>
              <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] p-2">
                {(raw.data ?? []).length === 0 ? (
                  <p className="p-2 text-xs text-[var(--color-text-subtle)]">
                    No active project approvers are available.
                  </p>
                ) : (
                  (raw.data ?? []).map((r) => {
                    const key = rowKey(r)
                    const selected = isSelected(r)
                    return (
                      <div
                        key={r.id}
                        className="flex items-center gap-2 rounded-[var(--radius-sm)] px-2 py-1 text-sm hover:bg-[var(--color-surface-2)]"
                      >
                        <label className="flex flex-1 cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={selected}
                            disabled={create.isPending || send.isPending}
                            onChange={() => toggleRow(r)}
                          />
                          <span className="flex-1 truncate">{displayName(r)}</span>
                          <span className="text-[10px] text-[var(--color-text-subtle)]">
                            {r.role}
                            {r.stakeholder_id ? ' · stakeholder' : ''}
                          </span>
                        </label>
                        {selected && (
                          <div className="flex items-center gap-2 text-[10px]">
                            <label className="flex items-center gap-1">
                              <input
                                type="checkbox"
                                checked={optionalMap.has(key)}
                                onChange={(e) => {
                                  const next = new Set(optionalMap)
                                  if (e.target.checked) next.add(key)
                                  else next.delete(key)
                                  setOptionalMap(next)
                                }}
                              />
                              optional
                            </label>
                            {canAssignVeto && (
                              <label className="flex items-center gap-1">
                                <input
                                  type="checkbox"
                                  checked={vetoMap.has(key)}
                                  onChange={(e) => {
                                    const next = new Set(vetoMap)
                                    if (e.target.checked) next.add(key)
                                    else next.delete(key)
                                    setVetoMap(next)
                                  }}
                                />
                                veto
                              </label>
                            )}
                          </div>
                        )}
                      </div>
                    )
                  })
                )}
              </div>
            </FormRow>
            {canSend ? (
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={sendImmediately}
                  onChange={(e) => setSendImmediately(e.target.checked)}
                  disabled={create.isPending || send.isPending}
                />
                Send immediately (notify approvers)
              </label>
            ) : (
              <p className="text-sm text-[var(--muted)]">
                Save a draft for project leadership to send.
              </p>
            )}
            {criticalChecks > 0 && (
              <p className="text-sm text-[var(--violet-text)]">
                {criticalChecks} critical{' '}
                {criticalChecks === 1
                  ? 'requirement needs'
                  : 'requirements need'}{' '}
                a current, passing check before sending. You can still save a
                draft.
              </p>
            )}
            {error && <p className="text-xs text-[var(--color-danger)]">{error}</p>}
          </DialogBody>
          <DialogFooter>
            <Button
              data-modal-cancel
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => onOpenChange(false)}
              disabled={create.isPending || send.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={create.isPending || send.isPending}
            >
              {create.isPending || send.isPending
                ? 'Creating…'
                : willSend
                  ? `Send V${version.sequence} for approval`
                  : 'Save approval request draft'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
