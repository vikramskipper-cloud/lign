import { lazy, Suspense, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Check, ChevronDown, CircleHelp, Plus } from 'lucide-react'
import { Button } from '@/ui/button'
import { DialogClose, Modal } from '@/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/ui/dropdown-menu'
import { useWorkspaces } from '@/shell/queries'
import { Skeleton } from '@/ui/skeleton'

interface Props {
  currentWorkspaceId: string
  currentName?: string
  iconOnly?: boolean
}

const LAST_WS_KEY = 'lign.lastWorkspaceId'

export function persistLastWorkspace(id: string) {
  try {
    localStorage.setItem(LAST_WS_KEY, id)
  } catch {
    /* localStorage may be blocked; not fatal */
  }
}

export function readLastWorkspace(): string | null {
  try {
    return localStorage.getItem(LAST_WS_KEY)
  } catch {
    return null
  }
}

/**
 * Workspace-context switcher. Hidden entirely when the user has exactly 1
 * workspace (APP 002 §6). Persists last choice to localStorage.
 */
export function WorkspaceSwitcher({ currentWorkspaceId, currentName, iconOnly=false }: Props) {
  const { data, isLoading } = useWorkspaces()
  const navigate = useNavigate()

  if (isLoading) return <Skeleton className={iconOnly?'h-7 w-7':'h-8 w-32'} />
  if (!data || data.length <= 1) {
    return !iconOnly&&currentName ? (
      <span className="text-sm font-medium text-[var(--color-text)]">{currentName}</span>
    ) : null
  }

  const switchTo = (id: string) => {
    navigate(`/workspace/${id}/projects`)
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className={iconOnly?'h-7 w-7 p-0':'gap-1.5 -ml-2'} aria-label="Switch workspace">
          {!iconOnly&&<span className="max-w-[12rem] truncate">{currentName ?? 'Workspace'}</span>}
          <ChevronDown className="h-4 w-4 opacity-70" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-[14rem]">
        <DropdownMenuLabel>Switch workspace</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {data.map((ws) => (
          <DropdownMenuItem key={ws.id} onSelect={() => switchTo(ws.id)}>
            <span className="flex-1 truncate">{ws.name}</span>
            {ws.id === currentWorkspaceId && <Check className="h-4 w-4" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

interface StudioWorkspaceSwitcherProps {
  organizationId: string
  workspaces: { id: string; name: string }[]
  selectedId: string | null
  canCreate: boolean
  onSelect: (id: string | null) => void
  onViewProjects: () => void
  onCreated: (id: string) => void
}

const NewWorkspaceDialog = lazy(() =>
  import('@/features/workspaces/NewWorkspaceDialog').then(({ NewWorkspaceDialog }) => ({
    default: NewWorkspaceDialog,
  })),
)

export function StudioWorkspaceSwitcher({
  organizationId,
  workspaces,
  selectedId,
  canCreate,
  onSelect,
  onViewProjects,
  onCreated,
}: StudioWorkspaceSwitcherProps) {
  const [dialog, setDialog] = useState<'guide' | 'create' | null>(null)
  const pendingDialog = useRef<typeof dialog>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const selected = workspaces.find((workspace) => workspace.id === selectedId)
  const title = selected?.name ?? (selectedId ? 'Unavailable workspace' : 'All workspaces')

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            ref={trigger}
            type="button"
            className="app-topbar-org app-org-button app-workspace-button"
            aria-label="Switch workspace"
            aria-description={title}
            title={title}
          >
            <span>{title}</span>
            <ChevronDown size={14} aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="lign-warm management-popover app-workspace-menu"
          onCloseAutoFocus={(event) => {
            if (!pendingDialog.current) return
            event.preventDefault()
            trigger.current?.focus()
            setDialog(pendingDialog.current)
            pendingDialog.current = null
          }}
        >
          <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => onSelect(null)} aria-current={!selectedId ? 'true' : undefined}>
            <span className="flex-1">All workspaces</span>
            {!selectedId && <Check size={16} aria-hidden="true" />}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {workspaces.map((workspace) => (
            <DropdownMenuItem
              key={workspace.id}
              onSelect={() => onSelect(workspace.id)}
              aria-current={workspace.id === selectedId ? 'true' : undefined}
            >
              <span className="min-w-0 flex-1 break-words">{workspace.name}</span>
              {workspace.id === selectedId && <Check size={16} aria-hidden="true" />}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          {canCreate && (
            <DropdownMenuItem
              onSelect={() => {
                pendingDialog.current = 'create'
              }}
            >
              <Plus size={16} aria-hidden="true" />
              <span>New workspace</span>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onSelect={() => {
              pendingDialog.current = 'guide'
            }}
          >
            <CircleHelp size={16} aria-hidden="true" />
            <span>How workspaces work</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog === 'guide' && (
        <Modal
          size="md"
          title="How workspaces work"
          subtitle="A workspace groups projects that share a team, a lead, or a part of your practice."
          className="lign-warm"
          onClose={() => setDialog(null)}
          footer={
            <>
              <DialogClose type="button">Close</DialogClose>
              <Button
                type="button"
                onClick={() => {
                  setDialog(null)
                  onViewProjects()
                }}
              >
                View all projects
              </Button>
            </>
          }
        >
          <dl className="space-y-3">
            <div>
              <dt className="font-semibold">When to add one</dt>
              <dd>
                Start with one. Add another when teams or leads manage separate groups of
                projects, such as Residential and Commercial, or London and Bengaluru.
              </dd>
            </div>
            <div>
              <dt className="font-semibold">Who can see what</dt>
              <dd>
                Studio owners and admins can see every workspace. A workspace lead
                oversees its projects. External guests see the projects they’re invited to.
              </dd>
            </div>
            <div>
              <dt className="font-semibold">How to switch</dt>
              <dd>
                Choose a workspace to focus your Overview or Projects list. Choose All
                workspaces to see the work you have access to across the studio.
              </dd>
            </div>
          </dl>
        </Modal>
      )}
      {dialog === 'create' && canCreate && (
        <Suspense fallback={<span className="sr-only" role="status">Loading workspace form…</span>}>
          <NewWorkspaceDialog
            organizationId={organizationId}
            open
            onOpenChange={(open) => {
              if (!open) setDialog(null)
            }}
            onCreated={onCreated}
          />
        </Suspense>
      )}
    </>
  )
}
