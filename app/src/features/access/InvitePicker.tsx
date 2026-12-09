import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { Check, ChevronDown } from 'lucide-react'
import { useDialogPortalContainer } from '@/ui/dialog'
import './invite-picker.css'

export function InvitePicker({ label, value, choices, disabled, onChange, onSearchChange, placeholder, searchLabel, hideLabel, initiallyOpen = false }: {
  label: string
  value: string
  choices: { id: string; name: string; context?: string; icon?: ReactNode; disabled?: boolean }[]
  disabled: boolean
  placeholder?: string
  searchLabel?: string
  hideLabel?: boolean
  initiallyOpen?: boolean
  onChange: (id: string) => void
  onSearchChange?: (query: string) => void
}) {
  const container = useDialogPortalContainer()
  const id = useId()
  const [open, setOpen] = useState(initiallyOpen)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(-1)
  const input = useRef<HTMLInputElement>(null)
  const selected = choices.find((choice) => choice.id === value)
  const matches = choices.filter((choice) =>
    onSearchChange || [choice.name, choice.context].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )

  function select(id: string) {
    onChange(id)
    setOpen(false)
  }

  function onSearchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!matches.length) return
      const direction = event.key === 'ArrowDown' ? 1 : -1
      let next = active < 0 && direction === -1 ? matches.length - 1 : (active + direction + matches.length) % matches.length
      for (let count = 0; count < matches.length && matches[next].disabled; count++) {
        next = (next + direction + matches.length) % matches.length
      }
      if (matches[next].disabled) return
      setActive(next)
      document.getElementById(id + '-' + next)?.scrollIntoView({ block: 'nearest' })
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (matches[active] && !matches[active].disabled) select(matches[active].id)
    }
  }

  return <div className="invite-picker">
    {!hideLabel && <label htmlFor={id}>{label}</label>}
    <Popover.Root open={open} onOpenChange={(next) => {
      setOpen(next)
      if (next) { setQuery(''); setActive(-1); onSearchChange?.('') }
    }}>
      <Popover.Trigger asChild>
        <button id={id} type="button" className="invite-picker-trigger" aria-label={label}
          aria-description={selected?.name} disabled={disabled}>
          <span className="invite-picker-identity">{selected?.icon}{selected?.name ?? placeholder ?? `Choose a ${label.toLowerCase()}`}</span>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      </Popover.Trigger>
      <Popover.Portal container={container}>
        <Popover.Content align="start" sideOffset={6} collisionPadding={12} className="invite-picker-popup"
          onOpenAutoFocus={(event) => { event.preventDefault(); input.current?.focus() }}>
          <input ref={input} role="combobox" aria-label={searchLabel ?? `Search ${label.toLowerCase()}s`}
            aria-expanded="true" aria-controls={id + '-options'} aria-autocomplete="list"
            aria-activedescendant={matches[active] ? id + '-' + active : undefined}
            placeholder={searchLabel ?? `Search ${label.toLowerCase()}s`} value={query}
            onChange={(event) => { setQuery(event.target.value); setActive(-1); onSearchChange?.(event.target.value) }} onKeyDown={onSearchKey} />
          <div role="listbox" aria-label={`${label} options`} id={id + '-options'}>
            {matches.map((choice, index) =>
              <button key={choice.id} id={id + '-' + index} type="button" role="option"
                aria-selected={value === choice.id} disabled={choice.disabled} data-highlighted={active === index}
                onClick={() => select(choice.id)}>
                {choice.icon ? <span className="invite-picker-identity">{choice.icon}<span>{choice.name}
                  {choice.context && <small>{choice.context}</small>}</span></span> : <><span>{choice.name}</span>
                  {choice.context && <small>{choice.context}</small>}</>}
                {value === choice.id && <Check size={16} aria-hidden="true" />}
              </button>,
            )}
            {!matches.length && <p>No matching {label.toLowerCase()}s.</p>}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  </div>
}
