import { useId, useRef, useState, type KeyboardEvent } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useDialogPortalContainer } from './dialog'
import './date-picker.css'

const shortDate = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
const longDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' })
const monthName = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' })
const shortWeekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' })
const longWeekday = new Intl.DateTimeFormat(undefined, { weekday: 'long' })

function dayKey(date: Date) {
  return [String(date.getFullYear()).padStart(4, '0'), String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')].join('-')
}

function addDays(day: Date, days: number) {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + days)
}

function addMonths(day: Date, months: number) {
  const target = new Date(day.getFullYear(), day.getMonth() + months, 1)
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()
  target.setDate(Math.min(day.getDate(), lastDay))
  return target
}

function startOfWeek(day: Date) {
  return addDays(day, -((day.getDay() + 6) % 7))
}

export function DatePicker({ id, label, value, onChange, disabled, today = dayKey(new Date()), disablePast = false, disableFuture = false, minDate, open: controlledOpen, onOpenChange, invalid, describedBy, placeholder = 'Pick a date' }: {
  id?: string
  label: string
  value: string
  onChange: (date: string) => void
  disabled?: boolean
  today?: string
  disablePast?: boolean
  disableFuture?: boolean
  minDate?: string
  open?: boolean
  onOpenChange?: (open: boolean) => void
  placeholder?: string
  invalid?: boolean
  describedBy?: string
}) {
  const container = useDialogPortalContainer()
  const heading = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const focusedDay = useRef<HTMLButtonElement>(null)
  const [localOpen, setLocalOpen] = useState(false)
  const open = controlledOpen ?? localOpen
  const [active, setActive] = useState(() => new Date())
  const todayDate = new Date(today + 'T12:00:00')
  const earliest = disablePast ? today : minDate
  const chosen = value ? new Date(value + 'T00:00:00') : null
  const monthStart = new Date(active.getFullYear(), active.getMonth(), 1)
  const first = startOfWeek(monthStart)
  const daysInMonth = new Date(active.getFullYear(), active.getMonth() + 1, 0).getDate()
  const leading = (monthStart.getDay() + 6) % 7
  const weeks = Array.from({ length: Math.ceil((leading + daysInMonth) / 7) },
    (_, week) => Array.from({ length: 7 }, (_, weekday) => addDays(first, week * 7 + weekday)))
  const activeKey = dayKey(active)

  function availableDay(day: Date) {
    const key = dayKey(day)
    if (earliest && key < earliest) return new Date(earliest + 'T12:00:00')
    return disableFuture && key > today ? todayDate : day
  }

  function focus(day: Date) {
    setActive(availableDay(day))
    requestAnimationFrame(() => focusedDay.current?.focus({ preventScroll: true }))
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>, day: Date) {
    const start = startOfWeek(day)
    const actions: Record<string, () => Date> = {
      ArrowLeft: () => addDays(day, -1),
      ArrowRight: () => addDays(day, 1),
      ArrowUp: () => addDays(day, -7),
      ArrowDown: () => addDays(day, 7),
      Home: () => start,
      End: () => addDays(start, 6),
      PageUp: () => addMonths(day, event.shiftKey ? -12 : -1),
      PageDown: () => addMonths(day, event.shiftKey ? 12 : 1),
    }
    if (!Object.hasOwn(actions, event.key)) return
    event.preventDefault()
    focus(actions[event.key]())
  }

  function changeOpen(next: boolean) {
    if (next) setActive(chosen ? availableDay(chosen) : todayDate)
    setLocalOpen(next)
    onOpenChange?.(next)
  }

  return <div className="date-picker" data-has-value={Boolean(chosen)}>
    <Popover.Root open={open} onOpenChange={changeOpen}>
      <Popover.Trigger asChild>
        <button ref={trigger} id={id} type="button" disabled={disabled} className="select-trigger date-picker-trigger"
          aria-label={label} aria-description={chosen ? longDate.format(chosen) : placeholder}
          aria-invalid={invalid || undefined} aria-describedby={describedBy}
          data-placeholder={!chosen || undefined}>
          <CalendarDays size={16} aria-hidden="true" />
          <span className="select-value">{chosen ? shortDate.format(chosen) : placeholder}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal container={container ?? document.fullscreenElement}>
        <Popover.Content className="date-picker-popup" side="bottom" align="start" sideOffset={6} collisionPadding={8}
          aria-label={'Choose ' + label.toLowerCase() + ' date'} onOpenAutoFocus={(event) => {
            event.preventDefault()
            focusedDay.current?.focus({ preventScroll: true })
          }}>
          <div className="date-picker-month">
            <button type="button" aria-label="Previous month"
              disabled={Boolean(earliest && dayKey(monthStart).slice(0, 7) <= earliest.slice(0, 7))}
              onClick={() => setActive(availableDay(addMonths(active, -1)))}><ChevronLeft size={16} aria-hidden="true" /></button>
            <strong id={heading} aria-live="polite">{monthName.format(active)}</strong>
            <button type="button" aria-label="Next month"
              disabled={disableFuture && dayKey(monthStart).slice(0, 7) >= today.slice(0, 7)}
              onClick={() => setActive(availableDay(addMonths(active, 1)))}><ChevronRight size={16} aria-hidden="true" /></button>
          </div>
          <table className="date-picker-grid" role="grid" aria-labelledby={heading}>
            <thead><tr>{weeks[0].map((day) => <th key={dayKey(day)} scope="col" aria-label={longWeekday.format(day)}>{shortWeekday.format(day)}</th>)}</tr></thead>
            <tbody>{weeks.map((week) => <tr key={dayKey(week[0])}>{week.map((day) => {
              const key = dayKey(day)
              const unavailable = Boolean(earliest && key < earliest) || (disableFuture && key > today)
              const isActive = key === activeKey && !unavailable
              return <td key={key} aria-selected={value === key}>
                <button type="button" tabIndex={isActive ? 0 : -1} ref={isActive ? focusedDay : undefined} disabled={unavailable}
                  aria-label={longDate.format(day)} aria-current={key === today ? 'date' : undefined}
                  data-adjacent={day.getMonth() !== active.getMonth() || undefined}
                  onKeyDown={(event) => navigate(event, day)} onClick={() => { onChange(key); changeOpen(false) }}>
                  {day.getDate()}
                </button>
              </td>
            })}</tr>)}</tbody>
          </table>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
    {chosen && <button type="button" className="date-picker-clear" aria-label={'Clear ' + label.toLowerCase() + ' date'}
      disabled={disabled} onClick={() => { onChange(''); trigger.current?.focus({ preventScroll: true }) }}>
      <X size={16} aria-hidden="true" />
    </button>}
  </div>
}
