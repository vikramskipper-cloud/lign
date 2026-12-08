import { requirementExamples } from './requirementExamples'

export function BriefRequirementExamples({ disciplines, disabled, add }: {
  disciplines: string[]
  disabled: boolean
  add: (title: string, check: string) => void
}) {
  const examples = requirementExamples(disciplines)
  if (examples.length === 0) return null
  return (
    <details className="rounded-xl border border-[var(--line)] p-3">
      <summary className="cursor-pointer text-sm font-medium">Requirement examples</summary>
      <ul className="mt-3 space-y-4">
        {examples.map(({ id, label, title, check }) => (
          <li key={id}>
            <p className="brief-muted">{label}</p>
            <p className="text-sm font-medium">{title}</p>
            <p className="brief-muted">{check}</p>
            <button type="button" className="brief-link" disabled={disabled} onClick={() => add(title, check)}>
              Add {label.toLowerCase()} example to draft
            </button>
          </li>
        ))}
      </ul>
    </details>
  )
}
