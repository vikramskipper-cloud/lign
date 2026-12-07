import * as React from 'react'
import { useNavigate } from 'react-router'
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
import { useCreateReleaseDraft } from './mutations'
import { packageTypeLabel } from './packageLabels'
import { RELEASE_TYPES, type ReleaseType } from './queries'

interface Props {
  workspaceId: string
  projectId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function CreateReleaseDialog({
  workspaceId,
  projectId,
  open,
  onOpenChange,
}: Props) {
  const nav = useNavigate()
  const [name, setName] = React.useState('')
  const [notes, setNotes] = React.useState('')
  const [channel, setChannel] = React.useState('')
  const [releaseType, setReleaseType] = React.useState<ReleaseType | ''>('')

  const create = useCreateReleaseDraft(workspaceId, projectId)

  const reset = () => {
    setName('')
    setNotes('')
    setChannel('')
    setReleaseType('')
  }

  const submit = async () => {
    if (!name.trim()) return
    const id = await create.mutateAsync({
      workspaceId,
      projectId,
      name: name.trim(),
      notes: notes.trim() || null,
      channel: channel.trim() || null,
      releaseType: (releaseType || null) as ReleaseType | null,
    })
    reset()
    onOpenChange(false)
    nav(`/workspace/${workspaceId}/project/${projectId}/release/${id}`)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>New package draft</DialogTitle>
          <DialogDescription>
            Add the drawing revisions and check their approval status before issuing
            the package.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="space-y-3">
            <FormRow label="Name">
              <Input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Q1 Client Package"
              />
            </FormRow>
            <FormRow label="Notes">
              <textarea
                className="min-h-24 w-full rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5 text-sm outline-none focus-visible:ring-1 focus-visible:ring-[var(--color-border-strong)]"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional context, changelog, distribution notes"
              />
            </FormRow>
            <div className="grid grid-cols-2 gap-3">
              <FormRow label="Package type">
                <select
                  className="w-full rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5 text-sm"
                  value={releaseType}
                  onChange={(e) =>
                    setReleaseType(e.target.value as ReleaseType | '')
                  }
                >
                  <option value="">Unset</option>
                  {RELEASE_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {packageTypeLabel(t)}
                    </option>
                  ))}
                </select>
              </FormRow>
              <FormRow label="Channel (label)">
                <Input
                  value={channel}
                  onChange={(e) => setChannel(e.target.value)}
                  placeholder="Optional free-form label"
                />
              </FormRow>
            </div>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button
            data-modal-cancel
            variant="secondary"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            data-modal-primary
            size="sm"
            disabled={!name.trim() || create.isPending}
            onClick={submit}
          >
            Save package draft
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
