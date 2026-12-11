import { Fragment, createContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Link, NavLink, useParams } from 'react-router'
import { Check, MousePointer, PanelLeft, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/ui/dropdown-menu'

export interface ShellEntry { key: string; label: string; to: string; icon: ReactNode; group?: string; route?: string }
type RailMode = 'hover' | 'expanded' | 'collapsed'
export const sidebarModes = [
  { value: 'expanded', label: 'Expanded', icon: PanelLeftOpen },
  { value: 'collapsed', label: 'Collapsed', icon: PanelLeftClose },
  { value: 'hover', label: 'Expand on hover', icon: MousePointer },
] as const
const openLayer = '[role="menu"][data-state="open"], [role="dialog"][data-state="open"], .select-popup[data-state="open"]'
export const MobileProjectNavigation = createContext<{ target: HTMLDivElement | null; close: () => void } | null>(null)
export const SidebarDisplay = createContext<ReturnType<typeof useRailMode> | null>(null)

function readMode(key: string): RailMode | null {
  try {
    const saved = localStorage.getItem(key)
    return saved === 'expanded' || saved === 'collapsed' || saved === 'hover' ? saved : null
  } catch { return null }
}

const expandedMinimum = '(min-width: 1024px)'
const defaultExpandedMinimum = '(min-width: 1280px)'

function subscribeToRailBreakpoints(notify: () => void) {
  const queries = [expandedMinimum, defaultExpandedMinimum].map((query) => window.matchMedia(query))
  queries.forEach((query) => query.addEventListener('change', notify))
  return () => queries.forEach((query) => query.removeEventListener('change', notify))
}

function viewportWidthClass() {
  if (window.matchMedia(defaultExpandedMinimum).matches) return 'wide'
  return window.matchMedia(expandedMinimum).matches ? 'medium' : 'narrow'
}

export function useRailMode(userId?: string) {
  const key = 'lign.sidebar.' + (userId ?? 'anonymous')
  const [preference, setPreference] = useState(() => ({ key, mode: readMode(key) }))
  const viewport = useSyncExternalStore(subscribeToRailBreakpoints, viewportWidthClass)
  const saved = preference.key === key ? preference.mode : readMode(key)
  const mode = saved ?? (viewport === 'wide' ? 'expanded' : 'collapsed')
  return {
    mode,
    display: mode === 'expanded' && viewport === 'narrow' ? 'collapsed' : mode,
    setMode(mode: RailMode) {
      setPreference({ key, mode })
      try { localStorage.setItem(key, mode) } catch { /* The current session still remembers the selection. */ }
    },
  }
}

export function ShellRail({ entries, active, unread, dueEnquiries, settings, mobile, display, mode, setMode, onNavigate, children }: {
  entries: ShellEntry[]
  active: string
  unread: number
  dueEnquiries: number
  settings?: ShellEntry
  mobile?: boolean
  display: RailMode
  mode: RailMode
  setMode: (mode: RailMode) => void
  onNavigate?: () => void
  children?: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [instant, setInstant] = useState(false)
  const mouse = useRef(false)
  const focus = useRef(false)
  const keyboard = useRef(false)
  const dragging = useRef(false)
  const controlOpen = useRef(false)
  const timer = useRef<number>()
  const hoverMode = !mobile && display === 'hover'
  const expanded = mobile || display === 'expanded' || (hoverMode && open)
  const schedule = (expand: boolean, delay: number) => {
    if (!hoverMode) return
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      if (expand ? dragging.current || document.querySelector(openLayer) : controlOpen.current) return
      setInstant(false)
      setOpen(expand)
    }, delay)
  }
  const collapse = () => {
    window.clearTimeout(timer.current)
    setInstant(true)
    setOpen(false)
  }

  useEffect(() => {
    if (!hoverMode) { setOpen(false); return }
    const keyboardNavigation = (event: KeyboardEvent) => {
      if (event.key === 'Tab') keyboard.current = true
    }
    const pointerNavigation = () => {
      keyboard.current = false
      focus.current = false
    }
    const startDrag = () => {
      dragging.current = true
      window.clearTimeout(timer.current)
      setOpen(false)
    }
    const stopDrag = () => { dragging.current = false }
    window.addEventListener('dragstart', startDrag, true)
    window.addEventListener('dragend', stopDrag, true)
    window.addEventListener('drop', stopDrag, true)
    window.addEventListener('keydown', keyboardNavigation, true)
    window.addEventListener('pointerdown', pointerNavigation, true)
    return () => {
      window.clearTimeout(timer.current)
      window.removeEventListener('dragstart', startDrag, true)
      window.removeEventListener('dragend', stopDrag, true)
      window.removeEventListener('drop', stopDrag, true)
      window.removeEventListener('keydown', keyboardNavigation, true)
      window.removeEventListener('pointerdown', pointerNavigation, true)
      dragging.current = false
      mouse.current = false
      focus.current = false
      keyboard.current = false
    }
  }, [hoverMode])
  const link = (entry: ShellEntry) => (
    <Link key={entry.key} to={entry.to} onClick={() => { if (hoverMode) collapse(); onNavigate?.() }} aria-label={entry.label} aria-description={entry.key === 'messages' && unread > 0 ? unread + ' unread conversations' : entry.key === 'enquiries' && dueEnquiries > 0 ? dueEnquiries + ' follow-ups due' : undefined} aria-current={active === entry.key ? 'page' : undefined}>
      <span className="rail-icon" aria-hidden="true">{entry.icon}</span>
      <span className="rail-label">{entry.label}</span>
      {entry.key === 'messages' && unread > 0 && (
        <span className="app-global-count" aria-label={unread + ' unread conversations'}>{unread > 99 ? '99+' : unread}</span>
      )}
      {entry.key === 'enquiries' && dueEnquiries > 0 && (
        <span className="app-global-count" aria-hidden="true">{dueEnquiries > 99 ? '99+' : dueEnquiries}</span>
      )}
      {!mobile && <span className="rail-tooltip" role="tooltip" aria-hidden="true">{entry.label}</span>}
    </Link>
  )
  return (
    <div className={'app-global-rail' + (mobile ? ' app-global-rail-mobile' : '')}
      data-expanded={expanded} data-mode={display} data-instant={instant}
      onPointerEnter={(event) => {
        if (event.pointerType !== 'mouse' || event.buttons) return
        mouse.current = true
        schedule(true, 250)
      }}
      onPointerLeave={() => { mouse.current = false; if (!focus.current) schedule(false, 250) }}
      onFocus={(event) => {
        if (!keyboard.current || !event.currentTarget.contains(event.target) || !event.target.matches(':focus-visible')) return
        focus.current = true
        schedule(true, 0)
      }}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return
        focus.current = false
        if (!mouse.current) schedule(false, 250)
      }}>
      <nav aria-label="Main" className="app-global-links">
        {entries.map((entry, index) => (
          <Fragment key={entry.key}>
            {entry.group && entry.group !== entries[index - 1]?.group && <>
              {expanded || mobile ? <div className="shell-menu-label rail-group-label">{entry.group}</div> : <div className="rail-divider" role="separator" />}
            </>}
            {link(entry)}
          </Fragment>
        ))}
      </nav>
      {children}
      <div className="rail-footer">
        {settings && link(settings)}
        <DropdownMenu onOpenChange={(value) => {
          controlOpen.current = value
          if (value) window.clearTimeout(timer.current)
          else if (!mouse.current && !focus.current) schedule(false, 250)
        }}>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label="Sidebar display">
              <span className="rail-icon"><PanelLeft size={20} aria-hidden="true" /></span>
              <span className="rail-label">Sidebar display</span>
              {!mobile && <span className="rail-tooltip" role="tooltip" aria-hidden="true">Sidebar display</span>}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="lign-warm shell-menu shell-rail-menu" side={mobile ? 'top' : 'right'} sideOffset={8} align="end">
            <DropdownMenuLabel className="shell-menu-label">Sidebar</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={mode} onValueChange={(value) => setMode(value as RailMode)}>
              {sidebarModes.map((item) => <DropdownMenuRadioItem value={item.value} key={item.value}>
                <item.icon size={16} aria-hidden="true" />
                {item.label}{mode === item.value && <Check size={15} className="shell-menu-check" aria-hidden="true" />}
              </DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}

export function SettingsNavigation({ org, admin, owner, canCrm, onNavigate }: { org: string; admin: boolean; owner: boolean; canCrm: boolean; onNavigate?: () => void }) {
  const { settings_tab, disciplineId } = useParams()
  const tab = disciplineId ? 'disciplines' : settings_tab ?? 'organisation'
  const item = (id: string, label: string) => (
    <Link onClick={onNavigate} to={`/settings/${id}?org=${org}`}
      aria-current={tab === id ? 'page' : undefined}>{label}</Link>
  )
  return <nav aria-label="Settings" className="shell-settings-nav">
    <div className="shell-settings-title">Settings</div>
    <div className="shell-menu-label">Organisation</div>
    {item('organisation', 'General')}
    {admin && item('workspaces', 'Workspaces')}
    {admin && item('modules', 'Modules')}
    {owner && item('billing', 'Billing')}
    <div className="shell-menu-label">Projects</div>
    {item('disciplines', 'Disciplines & briefs')}
    {item('approvals', 'Approvals & reviews')}
    {admin && canCrm && <>
      <div className="shell-menu-label">CRM</div>
      {item('discovery-quotes', 'Discovery quotes')}
    </>}
  </nav>
}

export const accountNavigation = [
  { path: '/account', label: 'Profile' },
  { path: '/account/notifications', label: 'Notifications' },
  { path: '/account/preferences', label: 'Preferences' },
  { path: '/account/security', label: 'Security' },
] as const

export function AccountNavigation({ onNavigate }: { onNavigate?: () => void }) {
  return <nav aria-label="Account" className="shell-settings-nav">
    <div className="shell-settings-title">Account</div>
    <div className="shell-menu-label">Personal</div>
    {accountNavigation.map(({ path, label }) => <NavLink key={path} to={path} end onClick={onNavigate}>{label}</NavLink>)}
  </nav>
}
