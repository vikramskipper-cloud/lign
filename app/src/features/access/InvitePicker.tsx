import { useId, type ReactNode } from 'react'
import { Select } from '@/ui/select'

export function InvitePicker({ label, value, choices, disabled, onChange, onSearchChange, placeholder, searchLabel, hideLabel, initiallyOpen }: {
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
  const id = useId()
  return <div className="grid gap-1.5">
    {!hideLabel && <label htmlFor={id}>{label}</label>}
    <Select id={id} label={label} value={value} disabled={disabled} placeholder={placeholder ?? `Choose a ${label.toLowerCase()}`}
      searchable searchLabel={searchLabel ?? `Search ${label.toLowerCase()}s`} initiallyOpen={initiallyOpen} onSearchChange={onSearchChange} onChange={onChange}
      options={choices.map(({ id, name, context, icon, disabled }) => ({ value: id, label: name, description: context, icon, disabled }))}
      showSelectedIcon />
  </div>
}
