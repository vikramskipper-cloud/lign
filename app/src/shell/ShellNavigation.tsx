import { createContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router'
import { Check, PanelLeft, Settings } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/ui/dropdown-menu'

export interface ShellEntry { key: string; label: string; to: string; icon: ReactNode }
type RailMode = 'hover' | 'expanded' | 'collapsed'
const modes: { value: RailMode; label: string }[] = [
  { value: 'expanded', label: 'Expanded' },
  { value: 'collapsed', label: 'Collapsed' },
  { value: 'hover', label: 'Expand on hover' },
]
export const MobileProjectNavigation = createContext<{ target: HTMLDivElement | null; close: () => void } | null>(null)

function readMode(key: string): RailMode {
  try {
    const saved = localStorage.getItem(key)
    return saved === 'expanded' || saved === 'collapsed' ? saved : 'hover'
  } catch { return 'hover' }
}

export function useRailMode(userId?: string) {
  const key = 'lign.sidebar.' + (userId ?? 'anonymous')
  const [preference, setPreference] = useState(() => ({ key, mode: readMode(key) }))
  return {
    mode: preference.key === key ? preference.mode : readMode(key),
    setMode(mode: RailMode) {
      setPreference({ key, mode })
      try { localStorage.setItem(key, mode) } catch { /* The current session still remembers the selection. */ }
    },
  }
}

export function ShellRail({ entries, active, unread, settings, mobile, forceCollapsed, mode, setMode, onNavigate, children }: {
  entries: ShellEntry[]
  active: string
  unread: number
  settings?: string
  mobile?: boolean
  forceCollapsed?: boolean
  mode: RailMode
  setMode: (mode: RailMode) => void
  onNavigate?: () => void
  children?: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [controlOpen, setControlOpen] = useState(false)
  const mouse = useRef(false)
  const focus = useRef(false)
  const timer = useRef<number>()
  const schedule = (expand: boolean, delay: number) => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setOpen(expand), delay)
  }
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const display = forceCollapsed ? 'collapsed' : mode
  const expanded = mobile || display === 'expanded' || (display === 'hover' && (open || controlOpen))
  const link = (entry: ShellEntry) => (
    <Link key={entry.key} to={entry.to} onClick={onNavigate} aria-label={entry.label} aria-description={entry.key === 'messages' && unread > 0 ? unread + ' unread conversations' : undefined} aria-current={active === entry.key ? 'page' : undefined}
      title={!mobile && display === 'collapsed' ? entry.label : undefined}>
      <span className="rail-icon" aria-hidden="true">{entry.icon}</span>
      <span className="rail-label">{entry.label}</span>
      {entry.key === 'messages' && unread > 0 && (
        <span className="app-global-count" aria-label={unread + ' unread conversations'}>{unread > 99 ? '99+' : unread}</span>
      )}
      {!mobile && display === 'collapsed' && <span className="rail-tooltip" aria-hidden="true">{entry.label}</span>}
    </Link>
  )
  const split = entries.findIndex((entry) => entry.key === 'library')
  return (
    <div className={'app-global-rail' + (mobile ? ' app-global-rail-mobile' : '')}
      data-expanded={expanded} data-mode={display}
      onPointerEnter={(event) => { if (event.pointerType === 'mouse') { mouse.current = true; schedule(true, 150) } }}
      onPointerLeave={() => { mouse.current = false; if (!focus.current) schedule(false, 200) }}
      onFocus={() => { focus.current = true; schedule(true, 0) }}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return
        focus.current = false
        if (!mouse.current) schedule(false, 200)
      }}>
      <nav aria-label="Main" className="app-global-links">
        {(split < 0 ? entries : entries.slice(0, split)).map(link)}
        {split > 0 && <div className="rail-divider" role="separator" />}
        {split >= 0 && entries.slice(split).map(link)}
      </nav>
      {children}
      <div className="rail-footer">
        {settings && link({ key: 'settings', to: settings, label: 'Settings', icon: <Settings size={20} /> })}
        <DropdownMenu open={controlOpen} onOpenChange={setControlOpen}>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label="Sidebar display">
              <span className="rail-icon"><PanelLeft size={20} aria-hidden="true" /></span>
              <span className="rail-label">Sidebar display</span>
              {!mobile && display === 'collapsed' && <span className="rail-tooltip" aria-hidden="true">Sidebar display</span>}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="lign-warm shell-menu" side={mobile ? 'top' : 'right'} align="end">
            <DropdownMenuRadioGroup value={mode} onValueChange={(value) => setMode(value as RailMode)}>
              {modes.map((item) => <DropdownMenuRadioItem value={item.value} key={item.value}>
                {item.label}{mode === item.value && <Check size={15} className="shell-menu-check" aria-hidden="true" />}
              </DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}

export function SettingsNavigation({ org, admin, mobile, onNavigate }: { org: string; admin: boolean; mobile?: boolean; onNavigate?: () => void }) {
  const { settings_tab: tab } = useParams()
  const items = [
    { id: 'organisation', label: 'General' },
    ...(admin ? [{ id: 'workspaces', label: 'Workspaces' }] : []),
    { id: 'members', label: 'Members & access' },
    { id: 'billing', label: 'Billing' },
  ]
  return <nav aria-label="Settings" className={'shell-settings-nav' + (mobile ? ' is-mobile' : '')}>
    <div className="shell-settings-title">Settings</div>
    <div className="shell-menu-label">Organisation</div>
    {items.map((item) => <Link key={item.id} onClick={onNavigate} to={`/settings/${item.id}?org=${org}`}
      aria-current={(tab === item.id || (!tab && item.id === 'organisation')) ? 'page' : undefined}>{item.label}</Link>)}
  </nav>
}
