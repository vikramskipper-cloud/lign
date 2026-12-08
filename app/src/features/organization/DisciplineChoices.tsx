import { useId } from 'react'
import { currentDisciplines, DESIGN_DISCIPLINES } from './disciplines'

export function DisciplineChoices({ value, onChange, disabled = false }: {
  value: string[]
  onChange: (ids: string[]) => void
  disabled?: boolean
}) {
  const id = useId()
  const selected = currentDisciplines(value)
  return (
    <fieldset disabled={disabled} className="space-y-3">
      <legend className="text-sm font-semibold">Which disciplines does your studio cover?</legend>
      <p className="text-xs leading-relaxed text-[var(--muted)]">
        Select the disciplines you use. A selected primary discipline can prefill the starting brief for new projects.
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        {DESIGN_DISCIPLINES.map((discipline) => (
          <label key={discipline.id} className="flex items-start gap-2 rounded-lg border border-[var(--line)] p-3 text-sm">
            <input
              className="mt-1 accent-[var(--violet)]"
              type="checkbox"
              aria-label={discipline.label}
              aria-describedby={id + discipline.id}
              checked={selected.includes(discipline.id)}
              onChange={(event) => onChange(event.target.checked
                ? [...selected, discipline.id]
                : selected.filter((id) => id !== discipline.id))}
            />
            <span className="grid gap-1">
              <span className="font-medium">{discipline.label}</span>
              <span id={id + discipline.id} className="text-xs text-[var(--muted)]">{discipline.description}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
