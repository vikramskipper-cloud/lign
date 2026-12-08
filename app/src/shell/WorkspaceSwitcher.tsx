import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { ArrowLeftRight, Check, ChevronDown, ChevronsUpDown, CircleHelp, Eye, Layers, LayoutGrid, Plus, Search } from 'lucide-react'
import { useSession } from '@/auth/SessionProvider'
import { profileInitials } from '@/lib/profileInitials'
import { supabase } from '@/lib/supabase'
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
import '@/features/workspaces/workspace-polish.css'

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
      <DropdownMenuContent align="start" className="lign-warm shell-menu shell-switcher-menu">
        <DropdownMenuLabel>Switch workspace</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {data.map((ws) => (
          <DropdownMenuItem key={ws.id} aria-current={ws.id === currentWorkspaceId ? 'true' : undefined} onSelect={() => switchTo(ws.id)}>
            <span className="flex-1 truncate">{ws.name}</span>
            {ws.id === currentWorkspaceId && <Check className="shell-menu-check h-4 w-4" />}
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

const guideSteps = [
  {
    icon: Layers,
    title: 'When to add one',
    description: 'Start with one. Add another when separate teams or leads run their own projects, e.g. Residential and Commercial, or London and Bengaluru.',
  },
  {
    icon: Eye,
    title: 'Who can see what',
    description: "Owners and admins see every workspace. A workspace lead oversees its projects. Clients only see projects they're invited to.",
  },
  {
    icon: ArrowLeftRight,
    title: 'How to switch',
    description: 'Pick a workspace in the top bar to focus Overview and Projects. Choose All workspaces to see everything you can access.',
  },
]

export function StudioWorkspaceSwitcher({
  organizationId,
  workspaces,
  selectedId,
  canCreate,
  onSelect,
  onViewProjects,
  onCreated,
}: StudioWorkspaceSwitcherProps) {
  const { user } = useSession()
  const [menuOpen, setMenuOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [dialog, setDialog] = useState<'guide' | 'create' | null>(null)
  const pendingDialog = useRef<typeof dialog>(null)
  const openCreateAfterGuide = useRef(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const guidePrimary = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const selected = workspaces.find((workspace) => workspace.id === selectedId)
  const title = selected?.name ?? (selectedId ? 'Unavailable workspace' : 'All workspaces')
  const searchable = workspaces.length > 8
  useEffect(() => {
    if (!menuOpen || !searchable) return
    const frame = requestAnimationFrame(() => searchInput.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [menuOpen, searchable])
  const visibleWorkspaces = workspaces.filter((workspace) =>
    workspace.name.toLowerCase().includes(search.trim().toLowerCase()),
  )
  const counts = useQueries({
    queries: (menuOpen ? visibleWorkspaces : []).map((workspace) => ({
      queryKey: ['project-portfolio', user?.id, organizationId, 'workspace-count', workspace.id],
      enabled: Boolean(user) && workspace.id !== selectedId,
      staleTime: 30_000,
      queryFn: async ({ signal }) => {
        const { count, error } = await supabase
          .from('project_directory')
          .select('id', { count: 'exact', head: true })
          .eq('workspace_id', workspace.id)
          .is('archived_at', null)
          .neq('status', 'archived')
          .abortSignal(signal)
        if (error) throw error
        return count
      },
    })),
  })

  return (
    <>
      <DropdownMenu
        open={menuOpen}
        onOpenChange={(open) => {
          setMenuOpen(open)
          if (!open) setSearch('')
        }}
      >
        <DropdownMenuTrigger asChild>
          <button
            ref={trigger}
            type="button"
            className="shell-switcher shell-workspace-switcher"
            aria-label="Switch workspace"
            aria-description={title}
            title={title}
          >
            <LayoutGrid size={16} className="shell-switcher-decoration" aria-hidden="true" />
            <span className="shell-switcher-name">{title}</span>
            <ChevronsUpDown size={14} className="shell-switcher-decoration shell-chevron" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          ref={menu}
          align="start"
          className="lign-warm shell-menu app-workspace-menu"
          onCloseAutoFocus={(event) => {
            if (!pendingDialog.current) return
            event.preventDefault()
            trigger.current?.focus()
            setDialog(pendingDialog.current)
            pendingDialog.current = null
          }}
        >
          {searchable && (
            <div className="workspace-menu-search">
              <Search size={16} aria-hidden="true" />
              <input
                ref={searchInput}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                aria-label="Search workspaces"
                placeholder="Search workspaces"
                onKeyDown={(event) => {
                  if (event.key === 'Escape') return
                  event.stopPropagation()
                  if (!['ArrowDown', 'ArrowUp', 'Tab'].includes(event.key)) return
                  event.preventDefault()
                  const rows = menu.current?.querySelectorAll<HTMLElement>('[data-workspace-choice]')
                  if (!rows?.length) return
                  const target = event.key === 'ArrowUp' || event.shiftKey ? rows[rows.length - 1] : rows[1] ?? rows[0]
                  target.focus()
                }}
              />
            </div>
          )}
          <DropdownMenuItem
            data-workspace-choice
            onSelect={() => onSelect(null)}
            aria-current={!selectedId ? 'true' : undefined}
            onKeyDown={(event) => {
              if (!searchable || event.key !== 'ArrowUp') return
              event.preventDefault()
              searchInput.current?.focus()
            }}
          >
            <LayoutGrid size={16} aria-hidden="true" />
            <span className="workspace-menu-name">All workspaces</span>
            {!selectedId && <Check className="workspace-menu-check" size={16} aria-hidden="true" />}
          </DropdownMenuItem>
          <DropdownMenuSeparator className="workspace-menu-divider" />
          <DropdownMenuLabel className="workspace-menu-heading">Workspaces</DropdownMenuLabel>
          {visibleWorkspaces.map((workspace, index) => {
            const count = counts[index]?.data
            return (
              <DropdownMenuItem
                key={workspace.id}
                data-workspace-choice
                onSelect={() => onSelect(workspace.id)}
                aria-label={workspace.name}
                aria-describedby={workspace.id !== selectedId && count != null ? 'workspace-count-' + workspace.id : undefined}
                aria-current={workspace.id === selectedId ? 'true' : undefined}
              >
                <span className="workspace-menu-initial" aria-hidden="true">{profileInitials(workspace.name).slice(0, 1)}</span>
                <span className="workspace-menu-name">{workspace.name}</span>
                {workspace.id === selectedId ? (
                  <Check className="workspace-menu-check" size={16} aria-hidden="true" />
                ) : count != null && (
                  <span className="workspace-menu-count" id={'workspace-count-' + workspace.id}>
                    {count} {count === 1 ? 'project' : 'projects'}
                  </span>
                )}
              </DropdownMenuItem>
            )
          })}
          {!visibleWorkspaces.length && <p className="workspace-menu-empty">No matching workspaces.</p>}
          <DropdownMenuSeparator className="workspace-menu-divider" />
          {canCreate && (
            <DropdownMenuItem
              className="workspace-menu-create"
              onSelect={() => {
                pendingDialog.current = 'create'
              }}
            >
              <Plus size={16} aria-hidden="true" />
              <span>New workspace</span>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            className="workspace-menu-help"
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
          className="lign-warm workspace-guide"
          initialFocusRef={guidePrimary}
          onClose={() => setDialog(null)}
          onCloseAutoFocus={(event) => {
            if (!openCreateAfterGuide.current) return
            event.preventDefault()
            openCreateAfterGuide.current = false
            trigger.current?.focus()
            setDialog('create')
          }}
          footer={
            <>
              <DialogClose type="button">Close</DialogClose>
              <Button
                ref={guidePrimary}
                type="button"
                onClick={() => {
                  openCreateAfterGuide.current = canCreate
                  setDialog(null)
                  if (!canCreate) onViewProjects()
                }}
              >
                {canCreate ? 'New workspace' : 'View all projects'}
              </Button>
            </>
          }
        >
          <dl className="workspace-guide-steps">
            {guideSteps.map(({ icon: Icon, title, description }) => (
              <div key={title}>
                <span className="workspace-guide-icon" aria-hidden="true"><Icon size={18} /></span>
                <dt>{title}</dt>
                <dd>{description}</dd>
              </div>
            ))}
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
