import { useNavigate } from 'react-router'
import { Check, ChevronDown } from 'lucide-react'
import { Button } from '@/ui/button'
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
      <span className="text-sm font-medium text-[--color-text]">{currentName}</span>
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
  workspaces: { id: string; name: string }[]
  selectedId: string | null
  onSelect: (id: string | null) => void
}

export function StudioWorkspaceSwitcher({
  workspaces,
  selectedId,
  onSelect,
}: StudioWorkspaceSwitcherProps) {
  const selected = workspaces.find((workspace) => workspace.id === selectedId)
  const title = selected?.name ?? (selectedId ? 'Unavailable workspace' : 'All workspaces')

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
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
      <DropdownMenuContent align="start" className="lign-warm management-popover app-workspace-menu">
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
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
