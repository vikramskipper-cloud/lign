import { useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from '@/ui/dropdown-menu'

export function SettingsPicker({ id, label, value, choices, disabled, onChange }: {
  id: string
  label: string
  value: string
  choices: { value: string; label: string }[]
  disabled?: boolean
  onChange: (value: string) => void
}) {
  const [search, setSearch] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const current = choices.find((choice) => choice.value === value)?.label ?? value
  const visible = choices.filter((choice) =>
    (choice.label + ' ' + choice.value).toLowerCase().includes(search.trim().toLowerCase()))
  return <DropdownMenu onOpenChange={(open) => {
    if (open) { setSearch(''); requestAnimationFrame(() => input.current?.focus()) }
  }}>
    <DropdownMenuTrigger asChild>
      <button id={id} type="button" className="auth-field studio-search-trigger" disabled={disabled}
        aria-label={label + ', ' + current}>
        <span>{current}</span><ChevronDown size={15} aria-hidden="true" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent ref={menu} align="start" className="lign-warm shell-menu studio-search-menu">
      <div className="shell-menu-search">
        <input ref={input} type="search" aria-label={`Search ${label.toLowerCase()}`} placeholder="Search…"
          value={search} onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' || event.key === 'Tab') return
            event.stopPropagation()
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              menu.current?.querySelector<HTMLElement>('[role="menuitemradio"]')?.focus()
            }
          }} />
      </div>
      <DropdownMenuRadioGroup className="studio-search-options" value={value} onValueChange={onChange}>
        {visible.map((choice) => <DropdownMenuRadioItem key={choice.value} value={choice.value}>
          {choice.label}{choice.value === value && <Check size={15} className="shell-menu-check" aria-hidden="true" />}
        </DropdownMenuRadioItem>)}
      </DropdownMenuRadioGroup>
      {!visible.length && <p className="shell-menu-empty" role="status">No matches</p>}
    </DropdownMenuContent>
  </DropdownMenu>
}
