import { lazy, Suspense } from 'react'
import { Link } from 'react-router'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogBody,
  DialogHeader,
  DialogCloseFooter,
} from '@/ui/dialog'
import { useActiveWorkspaceId } from '@/shell/useActiveWorkspace'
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
  const active = useActiveWorkspaceId(),
    selected =
      workspaces.find((w) => w.id === active.workspaceId)?.id ??
      workspaces[0]?.id
  if (selected)
    return (
      <Suspense
        fallback={open ? <p role="status">Loading project form…</p> : null}
      >
        <NewProjectDialog
          workspaceId={selected}
          workspaces={workspaces}
          open={open}
          onOpenChange={onOpenChange}
        />
      </Suspense>
    )
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md" className="lign-warm">
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
          <DialogDescription>
            You need a workspace with project creation access.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Link
            className="auth-link"
            to={`/settings/workspaces?org=${orgId}`}
            onClick={() => onOpenChange(false)}
          >
            Open workspace settings
          </Link>
        </DialogBody>
        <DialogCloseFooter />
      </DialogContent>
    </Dialog>
  )
}
