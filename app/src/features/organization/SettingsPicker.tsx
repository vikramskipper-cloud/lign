import { Select } from '@/ui/select'

export function SettingsPicker({ id, label, value, choices, disabled, onChange }: {
  id: string
  label: string
  value: string
  choices: { value: string; label: string }[]
  disabled?: boolean
  onChange: (value: string) => void
}) {
  const current = choices.find((choice) => choice.value === value)?.label ?? value
  return <Select id={id} label={label + ', ' + current} value={value} disabled={disabled} placeholder={value}
    options={choices.map((choice) => ({ ...choice, searchText: choice.value }))}
    searchLabel={`Search ${label.toLowerCase()}`} onChange={onChange} />
}
