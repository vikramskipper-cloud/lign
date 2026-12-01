import { lazy, Suspense, useState } from 'react'
import { Link } from 'react-router'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/ui/dialog'
import { Button } from '@/ui/button'
import type { WorkspaceRow } from '@/shell/queries'
const NewProjectDialog = lazy(() =>
  import('./NewProjectDialog').then((m) => ({ default: m.NewProjectDialog })),
)
export default function OrganizationNewProject({
  orgId,
  workspaces,
  open,
  onOpenChange,
}: {
  orgId: string
  workspaces: WorkspaceRow[]
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const [chosen, setChosen] = useState('')
  const selected =
    workspaces.length === 1
      ? workspaces[0]?.id
      : workspaces.some((w) => w.id === chosen)
        ? chosen
        : ''
  const [continuing, setContinuing] = useState(false)
  const close = (value: boolean) => {
    if (!value) {
      setContinuing(false)
      setChosen('')
    }
    onOpenChange(value)
  }
  if (open && selected && (continuing || workspaces.length === 1))
    return (
      <Suspense fallback={<p role="status">Loading project form…</p>}>
        <NewProjectDialog workspaceId={selected} open onOpenChange={close} />
      </Suspense>
    )
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="lign-warm management-dialog">
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
          <DialogDescription>
            Choose the workspace responsible for this project.
          </DialogDescription>
        </DialogHeader>
        {workspaces.length ? (
          <>
            <label className="text-sm">
              Workspace
              <select
                className="auth-field mt-2 w-full"
                aria-label="Project workspace"
                value={chosen}
                onChange={(e) => setChosen(e.target.value)}
              >
                <option value="">Choose a workspace</option>
                {workspaces.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
            <Button disabled={!selected} onClick={() => setContinuing(true)}>
              Continue
            </Button>
          </>
        ) : (
          <p className="text-sm">
            You need a workspace with project creation access.{' '}
            <Link
              className="auth-link"
              to={`/settings/workspaces?org=${orgId}`}
              onClick={() => close(false)}
            >
              Open workspace settings to create a workspace or check access.
            </Link>
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}
