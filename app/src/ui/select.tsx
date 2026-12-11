import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '@/lib/cn'
import { useDialogPortalContainer } from './dialog'
import './select.css'

export type SelectOption<V extends string = string> = {
  value: V
  label: string
  description?: string
  group?: string
  detail?: ReactNode
  icon?: ReactNode
  searchText?: string
  disabled?: boolean
  keepOpen?: boolean
}

type SelectProps<V extends string> = {
  label: string
  value: V
  options: readonly SelectOption<V>[]
  onChange: (value: V) => void
  id?: string
  name?: string
  placeholder?: string
  triggerLabel?: string
  disabled?: boolean
  describedBy?: string
  className?: string
  searchable?: boolean
  searchLabel?: string
  searchPlaceholder?: string
  emptyMessage?: string
  onSearchChange?: (query: string) => void
  onOpenChange?: (open: boolean) => void
  initiallyOpen?: boolean
  open?: boolean
  openAtTop?: boolean
  showSelectedIcon?: boolean
}

export function SelectPopup({ children, ...props }: React.ComponentPropsWithoutRef<typeof Popover.Content>) {
  const modal = useDialogPortalContainer()
  return <Popover.Portal container={modal ?? document.fullscreenElement}>
    <Popover.Content {...props} role="presentation" className="select-popup"
      side="bottom" align="start" sideOffset={6} collisionPadding={8}>{children}</Popover.Content>
  </Popover.Portal>
}

export function SelectOptionRow({ option, selected, highlighted, ...props }: {
  option: SelectOption; selected?: boolean; highlighted?: boolean
} & React.ComponentPropsWithoutRef<'button'>) {
  return <button {...props} type="button" role="option" aria-label={option.label}
    aria-description={option.description} aria-selected={Boolean(selected)}
    tabIndex={-1} disabled={option.disabled} data-highlighted={highlighted || undefined} className="select-option">
    {option.icon && <span className="select-leading">{option.icon}</span>}
    <span className="select-option-copy">
      <span>{option.label}</span>
      {option.description && <small title={option.description}>{option.description}</small>}
    </span>
    {option.detail && <span className="select-option-detail">{option.detail}</span>}
    <span className="select-option-check" aria-hidden="true">{selected && <Check size={16} />}</span>
  </button>
}

export function Select<V extends string>({
  label, value, options, onChange, id, name, placeholder, triggerLabel, disabled, describedBy, className,
  searchable: alwaysSearch, searchLabel, searchPlaceholder, emptyMessage = 'No matches.', onSearchChange, onOpenChange, initiallyOpen = false, open: controlledOpen,
  openAtTop = false, showSelectedIcon = false,
}: SelectProps<V>) {
  const uid = useId()
  const listId = uid + '-options'
  const [localOpen, setOpen] = useState(initiallyOpen)
  const open = controlledOpen ?? localOpen
  const [search, setSearch] = useState('')
  const [highlight, setHighlight] = useState<V>()
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const openScroll = useRef<ResizeObserver>()
  const typeAhead = useRef({ text: '', at: 0 })
  const searchable = alwaysSearch || Boolean(onSearchChange) || options.length > 8
  const selected = options.find((option) => option.value === value)
  const query = search.trim().toLocaleLowerCase()
  const visible = onSearchChange || !query ? options : options.filter(({ label, description, searchText }) =>
    [label, description, searchText].some((part) => part?.toLocaleLowerCase().includes(query)))
  const available = visible.filter((option) => !option.disabled)
  const index = available.findIndex((option) => option.value === highlight)

  useEffect(() => () => openScroll.current?.disconnect(), [])

  function setPopup(next: boolean) {
    openScroll.current?.disconnect()
    setOpen(next)
    onOpenChange?.(next)
    if (next) {
      setSearch('')
      setHighlight(undefined)
      typeAhead.current = { text: '', at: 0 }
      onSearchChange?.('')
    }
  }

  function scrollTo(value: V | undefined) {
    const viewport = list.current
    const option = value !== undefined ? document.getElementById(listId + '-' + value) : null
    if (!viewport || !option) return
    const item = option.getBoundingClientRect()
    const bounds = viewport.getBoundingClientRect()
    if (item.top < bounds.top) viewport.scrollTop -= bounds.top - item.top
    else if (item.bottom > bounds.bottom) viewport.scrollTop += item.bottom - bounds.bottom
  }

  function pick(option: SelectOption<V>) {
    if (!option.keepOpen) setPopup(false)
    onChange(option.value)
  }

  function keys(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || event.altKey || event.metaKey || event.ctrlKey) return
    openScroll.current?.disconnect()
    let next: SelectOption<V> | undefined
    switch (event.key) {
      case 'ArrowDown':
        next = available[(index + 1) % available.length]
        break
      case 'ArrowUp':
        next = available[index <= 0 ? available.length - 1 : index - 1]
        break
      case 'Home':
        next = available[0]
        break
      case 'End':
        next = available.at(-1)
        break
      case 'Enter':
      case ' ':
        if (event.key === ' ' && searchable) return
        event.preventDefault()
        if (available[index]) pick(available[index])
        return
      default: {
        if (searchable || event.key.length !== 1) return
        const now = Date.now()
        const letter = event.key.toLocaleLowerCase()
        const previous = now - typeAhead.current.at > 650 ? '' : typeAhead.current.text
        const text = previous + letter
        typeAhead.current = { text, at: now }
        const repeated = [...text].every((character) => character === letter)
        const start = repeated ? index + 1 : Math.max(0, index)
        next = [...available.slice(start), ...available.slice(0, start)]
          .find((option) => option.label.toLocaleLowerCase().startsWith(repeated ? letter : text))
      }
    }
    event.preventDefault()
    if (next) {
      setHighlight(next.value)
      scrollTo(next.value)
    }
  }

  return <>
    {name && <input type="hidden" name={name} value={value} />}
    <Popover.Root open={open} onOpenChange={setPopup}>
      <Popover.Trigger asChild>
        <button type="button" id={id} className={cn('select-trigger', className)} aria-label={label}
          aria-description={selected?.label} aria-describedby={describedBy} title={triggerLabel ? selected?.label : undefined} aria-haspopup="listbox"
          aria-controls={open ? listId : undefined} disabled={disabled}
          data-placeholder={!selected || undefined}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
            event.preventDefault()
            setPopup(true)
          }}>
          {showSelectedIcon && selected?.icon && <span className="select-leading">{selected.icon}</span>}
          <span className="select-value">{triggerLabel ?? selected?.label ?? placeholder ?? label}</span>
          <ChevronDown size={16} className="select-chevron" aria-hidden="true" />
        </button>
      </Popover.Trigger>
      <SelectPopup onKeyDown={keys} onOpenAutoFocus={(event) => {
        event.preventDefault()
        const focusTarget = input.current ?? list.current
        focusTarget?.focus({ preventScroll: true })
        const viewport = list.current
        if (openAtTop) {
          if (viewport) viewport.scrollTop = 0
          setHighlight(undefined)
          return
        }
        const initial = available.find((option) => option.value === value) ?? available[0]
        setHighlight(initial?.value)
        if (!viewport || !initial) return
        const observer = new ResizeObserver(() => {
          if (viewport.scrollHeight <= viewport.clientHeight) return
          scrollTo(initial.value)
          observer.disconnect()
        })
        openScroll.current?.disconnect()
        openScroll.current = observer
        observer.observe(viewport)
      }} onCloseAutoFocus={() => openScroll.current?.disconnect()}>
        {searchable && <input ref={input} className="select-search" type="text" role="combobox" autoComplete="off" data-dialog-transient
          aria-label={searchLabel ?? 'Search ' + label.toLocaleLowerCase()} placeholder={searchPlaceholder ?? 'Search…'}
          aria-expanded="true" aria-controls={listId} aria-autocomplete="list"
          aria-activedescendant={index >= 0 ? listId + '-' + highlight : undefined}
          value={search} onChange={(event) => {
            setSearch(event.target.value)
            setHighlight(undefined)
            onSearchChange?.(event.target.value)
          }} />}
        <div ref={list} role="listbox" aria-label={label + ' options'} id={listId} tabIndex={searchable ? -1 : 0}
          aria-activedescendant={!searchable && index >= 0 ? listId + '-' + highlight : undefined} className="select-options" data-open-at-top={openAtTop || undefined}>
          {visible.map((option, index) => <Fragment key={option.value}>
            {option.group && option.group !== visible[index - 1]?.group &&
              <div className="select-empty" aria-hidden="true">{option.group}</div>}
            <SelectOptionRow id={listId + '-' + option.value}
            option={option} selected={value === option.value} highlighted={highlight === option.value}
            onClick={() => pick(option)} />
          </Fragment>)}
        </div>
        {visible.length === 0 && <p role="status" className="select-empty">{emptyMessage}</p>}
      </SelectPopup>
    </Popover.Root>
  </>
}
