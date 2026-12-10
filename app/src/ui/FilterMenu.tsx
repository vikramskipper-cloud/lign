import * as Popover from '@radix-ui/react-popover'
import { Check, SlidersHorizontal, X } from 'lucide-react'
import { useId, useRef, useState, type ReactNode } from 'react'
import { useDialogPortalContainer } from './dialog'
import './filter-menu.css'

export type FilterOption = { value: string; label: string; icon?: ReactNode }
type FilterSection = {
  label: string
  options: FilterOption[]
  searchAfter?: number
  showSearch?: boolean
  value: string | string[]
  onChange: (value: string) => void
}

export type FilterChip = { label: string; remove: () => void }

function FilterGroup({ section }: { section: FilterSection }) {
  const name = useId()
  const [search, setSearch] = useState('')
  const keep = section.searchAfter
  const fixed = keep === undefined ? [] : section.options.slice(0, keep)
  const searchable = section.showSearch ?? (keep !== undefined && section.options.length - keep > 8)
  const options = searchable && search.trim()
    ? [...fixed, ...section.options.slice(keep).filter((option) => option.label.toLowerCase().includes(search.trim().toLowerCase()))]
    : section.options

  return <fieldset className="filter-menu-section">
    <legend>{section.label}</legend>
    {searchable && <input type="search" className="filter-menu-search" aria-label={`Search ${section.label.toLowerCase()} options`}
      placeholder="Search" value={search} onChange={(event) => setSearch(event.target.value)} />}
    {options.map((option) => {
      const checked = Array.isArray(section.value) ? section.value.includes(option.value) : section.value === option.value
      return <label key={option.value} className="filter-menu-option" data-selected={checked}>
        <input type={Array.isArray(section.value) ? 'checkbox' : 'radio'} name={name} checked={checked}
          onChange={() => section.onChange(option.value)} />
        {option.icon && <span className="filter-menu-option-icon" aria-hidden="true">{option.icon}</span>}
        <span className="filter-menu-option-label">{option.label}</span>
        {checked && <Check size={16} className="filter-menu-check" aria-hidden="true" />}
      </label>
    })}
  </fieldset>
}

export function FilterChips({ chips }: { chips: FilterChip[] }) {
  return chips.length ? <div className="filter-chips" role="group" aria-label="Active filters">
    {chips.map((chip) => <button key={chip.label} type="button" aria-label={`Remove ${chip.label}`} onClick={chip.remove}>
      {chip.label}<X size={12} aria-hidden="true" />
    </button>)}
  </div> : null
}

export function FilterMenu({ sections, chips, clear }: { sections: FilterSection[]; chips: FilterChip[]; clear: () => void }) {
  const container = useDialogPortalContainer()
  const trigger = useRef<HTMLButtonElement>(null)
  return <Popover.Root>
    <Popover.Anchor className="filter-menu-pill" data-active={chips.length > 0}>
      <Popover.Trigger ref={trigger} className="filter-menu-trigger" type="button">
        <SlidersHorizontal size={14} aria-hidden="true" />Filter{chips.length > 0 && ` · ${chips.length}`}
      </Popover.Trigger>
      {chips.length > 0 && <button className="filter-menu-reset" type="button" aria-label="Clear filters" onClick={() => {
        clear()
        trigger.current?.focus({ preventScroll: true })
      }}>
        <X size={14} aria-hidden="true" />
      </button>}
    </Popover.Anchor>
    <Popover.Portal container={container ?? undefined}>
      <Popover.Content className="filter-menu-surface" data-in-dialog={Boolean(container)} aria-label="Filters" align="end" sideOffset={6} collisionPadding={8}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          const panel = event.target as HTMLElement
          panel.querySelector<HTMLInputElement>('input:not([type="search"])')?.focus({ preventScroll: true })
        }}>
        {sections.map((section) => <FilterGroup key={section.label} section={section} />)}
        {chips.length > 0 && <div className="filter-menu-footer"><button type="button" onClick={(event) => {
          event.currentTarget.closest('.filter-menu-surface')?.querySelector<HTMLInputElement>('input:not([type="search"])')?.focus()
          clear()
        }}>Clear filters</button></div>}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>
}
