import * as React from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import {
  Home,
  FolderOpen,
  Library,
  MessageCircle,
  Menu,
  Users,
  Settings,
  ChevronDown,
} from 'lucide-react'
import { useInternalChats } from '@/features/messages/chatQueries'
import { NotificationBell } from '@/features/notifications/NotificationBell'
import { UserMenu } from './UserMenu'
import { Wordmark } from '@/auth/AuthShell'
import { useNavigationContext } from './navigationContext'
import { useRouteWorkspaceId } from './useRouteWorkspaceId'
import { StudioWorkspaceSwitcher } from './WorkspaceSwitcher'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/ui/dropdown-menu'
import { useSharedProjects } from '@/features/shared-projects/queries'
import { savedProjectsPath } from '@/features/projects/portfolioReturn'
import { Drawer } from '@/ui/dialog'
import { MainLoadingContext } from './mainLoading'
import '@/styles/auth-theme.css'

/** Global destinations only; workspace/project navigation belongs to its layout. */
export function AppShell({ children }: { children: React.ReactNode }) {
  const shared = useSharedProjects()
  const [mainLoading, setMainLoading] = React.useState('')
  const context = useNavigationContext(),
    { pathname, search } = useLocation(),
    navigate = useNavigate()
  const routeWorkspace = useRouteWorkspaceId()
  const currentParams = new URLSearchParams(search)
  const chats = useInternalChats(context.organizationId, context.isMember)
  const unreadChats = chats.data?.filter((chat) => chat.unread).length ?? 0
  const [navOpen, setNavOpen] = React.useState(false),
    toggle = React.useRef<HTMLButtonElement>(null)
  React.useEffect(() => setNavOpen(false), [pathname])
  React.useEffect(() => {
    const media = window.matchMedia('(min-width:1024px)')
    const close = () => {
      if (media.matches) setNavOpen(false)
    }
    media.addEventListener('change', close)
    return () => media.removeEventListener('change', close)
  }, [])
  const org = context.organizationId,
    overview = context.isMember ? `/overview${org ? '?org=' + org : ''}` : '/shared-projects',
    directory = pathname.startsWith('/workspace/') || pathname.startsWith('/projects/')
      ? savedProjectsPath(org, currentParams.get('projectsFrom'))
      : `/projects${org ? '?org=' + org : ''}`,
    showSharedProjects = !context.isMember || Boolean(shared.data?.length)
  const switchOrg = (id: string) => {
    setNavOpen(false)
    navigate(`/overview?org=${id}`)
  }
  const onlyStudio = context.organizations.length === 1 ? context.organizations[0] : undefined
  const studioWorkspaces = context.workspaces.filter(
    (workspace) =>
      workspace.organization_id === org && workspace.status === 'active',
  )
  const onStudioOverview =
    pathname === '/overview' ||
    (pathname.startsWith('/org/') && pathname.endsWith('/overview'))
  const selectedWorkspace =
    routeWorkspace ?? currentParams.get('workspace') ?? currentParams.get('ws')
  const switchWorkspace = (id: string | null) => {
    const onProjects = pathname === '/projects'
    if (!org || ((onStudioOverview || onProjects) && selectedWorkspace === id)) return
    const next = onStudioOverview || onProjects
      ? new URLSearchParams(search)
      : new URLSearchParams()
    next.set('org', org)
    next.delete('ws')
    next.delete('page')
    if (id) next.set('workspace', id)
    else next.delete('workspace')
    const destination = (onStudioOverview ? pathname : '/projects') + '?' + next
    if (destination !== pathname + search) navigate(destination)
  }
  const activeKey =
    pathname.startsWith('/settings') ||
    (pathname.startsWith('/org/') && pathname.endsWith('/settings'))
      ? 'settings'
      : pathname.endsWith('/library')
        ? 'library'
        : onStudioOverview || pathname === '/dashboard'
          ? 'overview'
          : pathname === '/people' ||
              (pathname.startsWith('/org/') &&
                (pathname.endsWith('/people') || pathname.endsWith('/access')))
            ? 'people'
            : pathname === '/messages'
              ? 'messages'
              : pathname.startsWith('/shared-projects')
                ? 'shared-projects'
                : pathname.startsWith('/workspace/') ||
                    pathname.startsWith('/projects')
                  ? 'projects'
                  : ''
  const entries = [
    ...(context.isMember
      ? [
          {
            key: 'overview',
            to: overview,
            label: 'Overview',
            icon: <Home size={17} />,
          },
          {
            key: 'projects',
            to: directory,
            label: 'Projects',
            icon: <FolderOpen size={17} />,
          },
        ]
      : []),
    ...(showSharedProjects
      ? [
          {
            key: 'shared-projects',
            to: '/shared-projects',
            label: 'Shared projects',
            icon: <FolderOpen size={17} />,
          },
        ]
      : []),
    ...(org && context.isMember
      ? [
          {
            key: 'messages',
            to: `/messages?org=${org}`,
            label: 'Messages',
            icon: <MessageCircle size={17} />,
          },
        ]
      : []),
    ...(context.isMember && org
      ? [
          {
            key: 'library',
            to: `/library?org=${org}`,
            label: 'Library',
            icon: <Library size={17} />,
          },
        ]
      : []),
    ...(org && context.isMember
      ? [
          {
            key: 'people',
            to: `/people?org=${org}`,
            label: 'People',
            icon: <Users size={17} />,
          },
        ]
      : []),
  ]
  const rail = (mobile: boolean) => (
    <div
      className={'app-global-rail ' + (mobile ? 'app-global-rail-mobile' : '')}
    >
      <nav aria-label="Main" className="app-global-links">
        {entries.map((e) => (
          <Link
            key={e.key}
            to={e.to}
            aria-current={activeKey === e.key ? 'page' : undefined}
            onClick={() => setNavOpen(false)}
          >
            <span aria-hidden="true">{e.icon}</span>
            <span>{e.label}</span>
            {e.key === 'messages' && unreadChats > 0 && (
              <span className="app-global-count" aria-label={`${unreadChats} unread conversations`}>
                {Math.min(unreadChats, 99)}
                {unreadChats > 99 ? '+' : ''}
              </span>
            )}
          </Link>
        ))}
      </nav>
      {context.isAdmin && org && (
        <Link
          className="app-settings-link"
          to={`/settings/organisation?org=${org}`}
          aria-current={activeKey === 'settings' ? 'page' : undefined}
        >
          <Settings size={17} aria-hidden="true" />
          Settings
        </Link>
      )}
    </div>
  )
  return (
    <div className="lign-warm app-frame">
      <header className="app-topbar app-global-topbar">
        <button
          ref={toggle}
          className="app-nav-toggle"
          aria-label="Open navigation"
          aria-expanded={navOpen}
          onClick={() => setNavOpen(!navOpen)}
        >
          <Menu size={20} />
        </button>
        <Link className="app-brand" to={overview} aria-label="LIGN home">
          <Wordmark />
        </Link>
        <span className="app-org-divider" aria-hidden="true">
          /
        </span>
        {context.organizations.length > 1 ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                className="app-topbar-org app-org-button"
                aria-label="Organisation switcher"
              >
                <span>{context.organizationName}</span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="lign-warm management-popover"
            >
              {context.organizations.map((studio) => (
                <DropdownMenuItem
                  key={studio.id}
                  onSelect={() => switchOrg(studio.id)}
                  aria-current={studio.id === org ? 'true' : undefined}
                >
                  {studio.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : onlyStudio && !context.isMember ? (
          <Link
            className="app-topbar-org app-org-button"
            to={'/overview?' + new URLSearchParams({ org: onlyStudio.id })}
          >
            <span>Back to {onlyStudio.name}</span>
          </Link>
        ) : (
          <span className="app-topbar-org app-org-button app-studio-name">
            <span>{context.organizationName}</span>
          </span>
        )}
        {org && context.isMember && (studioWorkspaces.length > 0 || context.isAdmin) && (
          <>
            <span className="app-org-divider app-workspace-divider" aria-hidden="true">
              /
            </span>
            <StudioWorkspaceSwitcher
              key={org}
              organizationId={org}
              workspaces={studioWorkspaces}
              selectedId={selectedWorkspace}
              canCreate={context.isAdmin}
              onSelect={switchWorkspace}
              onViewProjects={() => navigate('/projects?' + new URLSearchParams({ org }))}
              onCreated={(id) => {
                navigate('/projects?' + new URLSearchParams({ org, workspace: id }))
              }}
            />
          </>
        )}
        <span className="app-topbar-spacer" />
        <NotificationBell />
        <UserMenu />
      </header>
      <div className="app-frame-body">
        <aside className="app-global-sidebar">{rail(false)}</aside>
        <Drawer
          open={navOpen}
          title="Navigation"
          onClose={() => setNavOpen(false)}
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            toggle.current?.focus()
          }}
        >
          {rail(true)}
        </Drawer>
        <span className="sr-only" role="status">{mainLoading}</span>
        <MainLoadingContext.Provider value={setMainLoading}>
          <main className="app-main" aria-busy={mainLoading ? true : undefined}>{children}</main>
        </MainLoadingContext.Provider>
      </div>
    </div>
  )
}
