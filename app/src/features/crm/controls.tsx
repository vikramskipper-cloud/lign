import { Ellipsis } from 'lucide-react'
import type { ReactNode } from 'react'
import { Select } from '@/ui/select'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/ui/dropdown-menu'
import { profileInitials } from '@/lib/profileInitials'
import { dateKey } from './enquiryPresentation'
import { stages, type Stage } from './queries'

export function Segments<V extends string>({ label, value, options, select }: {
  label: string; value: V; options: readonly { value: V; label: string; count?: number }[]; select: (value: V) => void
}) {
  return <div className="crm-segments" role="tablist" aria-label={label} onKeyDown={(event) => {
    const index = options.findIndex((entry) => entry.value === value)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
      : event.key === 'ArrowRight' ? (index + 1) % options.length
      : event.key === 'ArrowLeft' ? (index + options.length - 1) % options.length : -1
    if (next < 0) return
    event.preventDefault()
    select(options[next].value)
    event.currentTarget.querySelectorAll('button')[next]?.focus()
  }}>
    {options.map((entry) => <button key={entry.value} type="button" role="tab" aria-selected={entry.value === value}
      tabIndex={entry.value === value ? 0 : -1} onClick={() => select(entry.value)}>
      {entry.label}{entry.count !== undefined && <small>{entry.count}</small>}
    </button>)}
  </div>
}

export function CrmSelect<V extends string>(props: React.ComponentProps<typeof Select<V>>) {
  return <Select {...props} className={props.className ?? 'crm-select'} />
}

export function MoreActions({ label, children, menuClassName = '' }: { label: string; children: ReactNode; menuClassName?: string }) {
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><button type="button" className="crm-icon-button" aria-label={label}><Ellipsis size={18} /></button></DropdownMenuTrigger>
    <DropdownMenuContent className={'lign-warm shell-menu crm-menu ' + menuClassName} align="end" sideOffset={6}>{children}</DropdownMenuContent>
  </DropdownMenu>
}

export function Avatar({ name, square = false }: { name?: string | null; square?: boolean }) {
  return <span aria-hidden="true" className="crm-avatar" data-square={square}>{profileInitials(name) || '?'}</span>
}

export function StagePill({ stage }: { stage: Stage }) {
  return <span className="crm-stage" data-stage={stage}>{stages.find(([value]) => value === stage)?.[1]}</span>
}

export function followUpLabel(day: string, open: boolean) {
  const days = (Date.parse(dateKey()) - Date.parse(day)) / 86400000
  if (open && days === 0) return 'Today'
  if (open && days > 0) return days + (days === 1 ? ' day overdue' : ' days overdue')
  return new Date(day + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

export function CrmSwitch({ label, checked, onChange, disabled, hint, accessibleLabel }: {
  label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean; hint?: string; accessibleLabel?: string
}) {
  return <button type="button" className="crm-switch-row" role="switch" aria-checked={checked} disabled={disabled}
    aria-label={accessibleLabel ?? label} aria-description={hint} onClick={() => onChange(!checked)}>
    <span><strong>{label}</strong>{hint && <small>{hint}</small>}</span>
    <span className="crm-switch" aria-hidden="true"><span /></span>
  </button>
}
