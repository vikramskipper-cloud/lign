import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { Building2, FolderOpen, FolderSymlink, Inbox, House, Library, Menu, MessageCircle, Search, Settings, Users } from 'lucide-react'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import { isModuleEnabled, useCrmModule } from '@/features/crm/module'
import { useEnquiryToday, useFollowUps } from '@/features/crm/enquiryPresentation'
import { useInternalChats } from '@/features/messages/chatQueries'
import { NotificationBell } from '@/features/notifications/NotificationBell'
import { useSharedProjects } from '@/features/shared-projects/queries'
import { savedProjectsPath } from '@/features/projects/portfolioReturn'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/ui/dialog'
import { useNavigationContext } from './navigationContext'
import { useRouteWorkspaceId } from './useRouteWorkspaceId'
import { StudioWorkspaceSwitcher } from './WorkspaceSwitcher'
import { AccountNavigation, MobileProjectNavigation, SettingsNavigation, ShellRail, SidebarDisplay, useRailMode, type ShellEntry } from './ShellNavigation'
import { MainLoadingContext } from './mainLoading'
import '@/styles/auth-theme.css'
import './shell.css'

const feedbackAddress = 'mailto:admin@lignhq.com?subject=LIGN%20feedback'
const ShellHelp = lazy(() => import('./ShellHelp').then((module) => ({ default: module.ShellHelp })))
const UserMenu = lazy(() => import('./UserMenu').then((module) => ({ default: module.UserMenu })))
const StudioSwitcher = lazy(() => import('./ShellSwitchers').then((module) => ({ default: module.StudioSwitcher })))
const ShellProjectSwitcher = lazy(() => import('./ShellProjectSwitcher'))
const CommandPalette = lazy(() => import('./CommandPalette'))

const navigation = [
  { key: 'overview', label: 'Overview', route: '/overview', icon: House },
  { key: 'messages', label: 'Messages', route: '/messages', icon: MessageCircle },
  { key: 'projects', label: 'Projects', route: '/projects', icon: FolderOpen, group: 'Design' },
  { key: 'shared-projects', label: 'Shared projects', route: '/shared-projects', icon: FolderSymlink, group: 'Design' },
  { key: 'library', label: 'Library', route: '/library', icon: Library, group: 'Design' },
  { key: 'enquiries', label: 'Enquiries', route: '/crm/enquiries', icon: Inbox, group: 'CRM', visibility: 'crm' },
  { key: 'clients', label: 'Clients', route: '/crm/clients', icon: Building2, group: 'CRM', visibility: 'crm' },
  { key: 'people', label: 'People', route: '/people', icon: Users, group: 'Studio' },
  { key: 'settings', label: 'Settings', route: '/settings', icon: Settings, pinned: true },
] as const

export function AppShell({ children }: { children: ReactNode }) {
  const shared = useSharedProjects()
  const { user } = useSession()
  const [mainLoading, setMainLoading] = useState('')
  const context = useNavigationContext()
  const location = useLocation()
  const { pathname, search } = location
  const { proj_id: projectId, projectId: deliveryProjectId } = useParams()
  const navigate = useNavigate()
  const routeWorkspace = useRouteWorkspaceId()
  const params = new URLSearchParams(search)
  const chats = useInternalChats(context.organizationId, context.isMember)
  const unreadChats = chats.data?.filter((chat) => chat.unread).length ?? 0
  const [navOpen, setNavOpen] = useState(false)
  const [mobileNavTarget, setMobileNavTarget] = useState<HTMLDivElement | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const searchTrigger = useRef<HTMLButtonElement>(null)
  const rail = useRailMode(user?.id)
  const viewer = Boolean(projectId && /\/asset\/[^/]+/.test(pathname))

  useEffect(() => setNavOpen(false), [pathname, search])
  const userId = user?.id
  useEffect(() => {
    const viewedProject = projectId ?? deliveryProjectId
    if (userId && viewedProject) void supabase.rpc('crm_touch_contact', { p_project: viewedProject })
  }, [userId, projectId, deliveryProjectId, pathname])
  useEffect(() => {
    const media = window.matchMedia('(min-width:900px)')
    const close = () => { if (media.matches) setNavOpen(false) }
    media.addEventListener('change', close)
    return () => media.removeEventListener('change', close)
  }, [])
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey) || event.altKey || event.repeat) return
      if (document.querySelector('[role="dialog"][data-state="open"]')) return
      event.preventDefault()
      setSearchOpen(true)
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])

  const org = context.organizationId
  const crm = useCrmModule(context.isMember ? org : undefined)
  const canCrm = isModuleEnabled(crm.data, 'crm') && crm.data?.allowed === true
  const enquiryToday = useEnquiryToday(canCrm ? org : undefined)
  const dueEnquiries = useFollowUps(canCrm ? org : undefined, enquiryToday).data ?? 0
  const onCrm = pathname === '/crm' || pathname.startsWith('/crm/')
  const overview = context.isMember ? `/overview${org ? '?org=' + org : ''}` : '/shared-projects'
  const directory = projectId || pathname.startsWith('/workspace/')
    ? savedProjectsPath(org, params.get('projectsFrom'))
    : `/projects${org ? '?org=' + org : ''}`
  const onSettings = pathname === '/settings' || pathname.startsWith('/settings/') || /^\/org\/[^/]+\/settings/.test(pathname)
  const onAccount = pathname === '/account' || pathname.startsWith('/account/')
  const onOverview = pathname === '/overview' || /^\/org\/[^/]+\/overview$/.test(pathname) || pathname === '/dashboard'
  const selectedWorkspace = routeWorkspace ?? params.get('workspace') ?? params.get('ws')
  const onlyStudio = context.organizations.length === 1 ? context.organizations[0] : undefined
  const workspaces = context.workspaces.filter((workspace) => workspace.organization_id === org && workspace.status === 'active')

  const switchWorkspace = (id: string | null) => {
    const onProjects = pathname === '/projects'
    const staysOnPage = onOverview || onProjects || onCrm || pathname === '/people'
    if (!org || (staysOnPage && selectedWorkspace === id)) return
    const next = staysOnPage ? new URLSearchParams(search) : new URLSearchParams()
    next.set('org', org)
    next.delete('ws')
    next.delete('page')
    if (onCrm) next.delete('record')
    if (pathname === '/people') next.delete('person')
    if (id) next.set('workspace', id)
    else next.delete('workspace')
    const destination = (onCrm ? pathname.split('/').slice(0, 3).join('/') : staysOnPage ? pathname : '/projects') + '?' + next
    if (destination !== pathname + search) navigate(destination)
  }

  const visible: (ShellEntry & { pinned?: boolean })[] = navigation
    .filter((item) => item.key === 'shared-projects' ||
      (context.isMember && (!('visibility' in item) || canCrm)))
    .map(({ key, label, route, icon: Icon, ...item }) => ({
      key, label, route, pinned: 'pinned' in item, group: 'group' in item ? item.group : undefined,
      to: key === 'overview' ? overview : key === 'projects' ? directory : route + (key !== 'shared-projects' && org ? '?org=' + org : ''),
      icon: <Icon size={20} />,
    }))
  const settings = visible.find((entry) => entry.pinned)
  const entries = visible.filter((entry) => !entry.pinned)
  const active = onSettings ? 'settings'
    : pathname.endsWith('/library') ? 'library'
    : onOverview ? 'overview'
    : /\/(?:people|access)$/.test(pathname) && !projectId && !pathname.startsWith('/workspace/') ? 'people'
    : projectId && !context.isMember ? 'shared-projects'
    : pathname.startsWith('/workspace/') ? 'projects'
    : entries.find((item) => pathname === item.route || pathname.startsWith(item.route + '/'))?.key ?? ''
  const closeMenu = () => setNavOpen(false)
  const display = viewer ? 'collapsed' : rail.display
  const railProps = { entries, active, unread: unreadChats, dueEnquiries, settings, display, mode: rail.mode, setMode: rail.setMode }
  return (
    <div className="lign-warm app-frame" data-viewer={viewer}>
      <header className="app-topbar app-global-topbar">
        <button ref={toggle} className="app-nav-toggle shell-icon" type="button" aria-label="Open menu" aria-expanded={navOpen}
          onClick={() => setNavOpen(true)}><Menu size={17} aria-hidden="true" /></button>
        <div className="shell-breadcrumb">
          <Link className="shell-mark" to={overview} aria-label="LIGN home">l<span>.</span></Link>
          <span className="shell-divider" aria-hidden="true">/</span>
          {context.isMember || context.organizations.length > 1 ? (
            <Suspense fallback={<span className="shell-switcher"><span className="shell-switcher-name">{context.organizationName}</span></span>}>
              <StudioSwitcher organizations={context.organizations} organization={context.isMember ? org : undefined} name={context.organizationName} />
            </Suspense>
          ) : onlyStudio ? (
            <Link className="shell-switcher" to={'/overview?org=' + onlyStudio.id}>
              <span className="shell-switcher-name">Back to {onlyStudio.name}</span>
            </Link>
          ) : <span className="shell-switcher"><span className="shell-switcher-name">{context.organizationName}</span></span>}
          {org && context.isMember && (workspaces.length > 0 || context.isAdmin) && <>
            <span className="shell-divider" aria-hidden="true">/</span>
            <StudioWorkspaceSwitcher key={org} organizationId={org} workspaces={workspaces} selectedId={selectedWorkspace}
              canCreate={context.isAdmin} onSelect={switchWorkspace}
              onViewProjects={() => navigate('/projects?org=' + org)}
              onSwitch={(id) => navigate('/projects?' + new URLSearchParams({ org, workspace: id }))} />
          </>}
          {projectId && <Suspense fallback={null}><ShellProjectSwitcher id={projectId} workspace={routeWorkspace} studioOrg={context.isMember ? org : undefined} /></Suspense>}
        </div>
        <div className="shell-utilities">
          <a className="shell-feedback" href={feedbackAddress}>Feedback</a>
          <button type="button" ref={searchTrigger} aria-label="Search" aria-keyshortcuts="Meta+K Control+K"
            className="shell-search-trigger" onClick={() => setSearchOpen(true)}>
            <Search size={16} aria-hidden="true" /><span>Search…</span><kbd>⌘K</kbd>
          </button>
          <Suspense fallback={<span className="shell-icon" aria-hidden="true" />}><ShellHelp /></Suspense>
          <NotificationBell />
          <Suspense fallback={<span className="shell-avatar" aria-hidden="true" />}><UserMenu active={onAccount} /></Suspense>
        </div>
      </header>
      <div className="app-frame-body">
        <aside className="app-global-sidebar" data-mode={display}>
          <ShellRail {...railProps} />
        </aside>
        {onSettings && org && context.isMember && <SettingsNavigation org={org} admin={context.isAdmin} owner={context.isOwner} canCrm={canCrm} />}
        {onAccount && <AccountNavigation />}
        <Dialog open={navOpen} onOpenChange={setNavOpen}>
          <DialogContent placement="drawer" data-side="left" drawerWidth={280} className="lign-warm shell-mobile-menu"
            onCloseAutoFocus={(event) => { event.preventDefault(); toggle.current?.focus() }}>
            <DialogHeader><DialogTitle>Navigation</DialogTitle></DialogHeader>
            <ShellRail {...railProps} mobile onNavigate={closeMenu}>
              {onSettings && org && context.isMember && <SettingsNavigation org={org} admin={context.isAdmin} owner={context.isOwner} canCrm={canCrm} onNavigate={closeMenu} />}
              {onAccount && <AccountNavigation onNavigate={closeMenu} />}
              {projectId && <div className="shell-mobile-project" ref={setMobileNavTarget} />}
              <a className="shell-mobile-feedback" href={feedbackAddress}>Feedback</a>
            </ShellRail>
          </DialogContent>
        </Dialog>
        <span className="sr-only" role="status">{mainLoading}</span>
        <MainLoadingContext.Provider value={setMainLoading}>
          <MobileProjectNavigation.Provider value={{ target: mobileNavTarget, close: closeMenu }}>
            <SidebarDisplay.Provider value={rail}>
              <main className="app-main" aria-busy={mainLoading ? true : undefined}>{children}</main>
            </SidebarDisplay.Provider>
          </MobileProjectNavigation.Provider>
        </MainLoadingContext.Provider>
      </div>
      {searchOpen && <Suspense fallback={null}>
        <CommandPalette canCrm={canCrm} entries={visible}
          org={context.isMember ? org : undefined} workspaces={context.workspaces} shared={shared.data ?? []}
          userId={user?.id} activePath={pathname + search} close={() => setSearchOpen(false)} returnFocus={searchTrigger} />
      </Suspense>}
    </div>
  )
}
