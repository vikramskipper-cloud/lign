import { useState } from 'react'
import { Button } from '@/features/planning/PlanningButton'
import { panel } from '@/features/planning/queries'
import ProposalSourcePicker from '@/features/planning/ProposalSourcePicker'
import { useProjectAreas } from '@/features/areas/queries'
import {
  designSignoffLabels,
  newDeliverable,
  type DesignSignoff,
  type PlannedDeliverable,
} from './model'

export function ProposalDeliverables({
  items,
  projectId,
  briefId,
  editable,
  disabled,
  onChange,
}: {
  items: PlannedDeliverable[]
  projectId: string
  briefId?: string
  editable: boolean
  disabled: boolean
  onChange: (items: PlannedDeliverable[]) => void
}) {
  const spaces = useProjectAreas(projectId)
  const [merge, setMerge] = useState<string[]>([])
  const picked = items.filter((item) => merge.includes(item.id))
  const canMerge =
    picked.length > 1 &&
    picked.every((item) => item.signoff === picked[0].signoff)
  const change = (id: string, patch: Partial<PlannedDeliverable>) =>
    onChange(
      items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    )

  const split = (item: PlannedDeliverable) => {
    const title = item.title.trim().slice(0, 185) || 'Design deliverable'
    onChange(
      items.flatMap((row) =>
        row.id === item.id
          ? [
              { ...row, title: title + ' · Part 1' },
              { ...row, id: crypto.randomUUID(), title: title + ' · Part 2' },
            ]
          : [row],
      ),
    )
  }
  const mergeSelected = () => {
    if (!canMerge) return
    const [first, ...remaining] = picked
    const rest = new Set(remaining.map((item) => item.id))
    onChange(
      items
        .filter((item) => !rest.has(item.id))
        .map((item) =>
          item.id === first.id
            ? {
                ...item,
                areaIds: [...new Set(picked.flatMap((row) => row.areaIds))],
                requirementIds: [
                  ...new Set(picked.flatMap((row) => row.requirementIds)),
                ],
                description: picked
                  .map((row) => row.description)
                  .filter(Boolean)
                  .join('\n\n'),
              }
            : item,
        ),
    )
    setMerge([])
  }

  return (
    <section className={panel} aria-label="Planned design deliverables">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Design deliverables</h2>
        <p className="text-sm">
          {items.length} planned ·{' '}
          {items.filter((item) => item.signoff === 'client').length} for client
          sign-off
        </p>
      </div>
      {!items.length && (
        <p className="text-sm">No deliverables listed in this proposal.</p>
      )}
      {items.map((item, index) => (
        <article
          key={item.id}
          className="space-y-3 rounded-lg border border-[var(--line)] p-3 text-sm"
        >
          {editable ? (
            <fieldset disabled={disabled} className="space-y-3">
              <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_12rem]">
                <label>
                  Deliverable name
                  <input
                    aria-label={`Deliverable ${index + 1} name`}
                    value={item.title}
                    maxLength={200}
                    className="auth-field mt-1 w-full"
                    onChange={(event) =>
                      change(item.id, { title: event.target.value })
                    }
                  />
                </label>
                <label>
                  Sign-off
                  <select
                    aria-label={`Deliverable ${index + 1} sign-off`}
                    value={item.signoff}
                    className="auth-field mt-1 w-full"
                    onChange={(event) =>
                      change(item.id, {
                        signoff: event.target.value as DesignSignoff,
                      })
                    }
                  >
                    {(
                      Object.entries(designSignoffLabels) as [
                        DesignSignoff,
                        string,
                      ][]
                    ).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="block">
                Agreed output
                <textarea
                  aria-label={`Deliverable ${index + 1} agreed output`}
                  value={item.description}
                  maxLength={2000}
                  className="auth-field mt-1 w-full"
                  onChange={(event) =>
                    change(item.id, { description: event.target.value })
                  }
                />
              </label>
              {item.description.length > 2000 && (
                <p role="alert">
                  Shorten the merged description to 2,000 characters before
                  saving.
                </p>
              )}
              <details>
                <summary className="cursor-pointer">
                  Spaces and requirements ·{' '}
                  {item.areaIds.length + item.requirementIds.length} linked
                </summary>
                <div className="mt-2 space-y-3">
                  {spaces.data?.areas
                    .filter(
                      (area) =>
                        !area.archived || item.areaIds.includes(area.id),
                    )
                    .map((area) => (
                      <label
                        className="flex min-h-10 items-center gap-2"
                        key={area.id}
                      >
                        <input
                          type="checkbox"
                          checked={item.areaIds.includes(area.id)}
                          onChange={(event) =>
                            change(item.id, {
                              areaIds: event.target.checked
                                ? [...item.areaIds, area.id]
                                : item.areaIds.filter((id) => id !== area.id),
                            })
                          }
                        />
                        {area.path}
                        {area.archived ? ' (archived)' : ''}
                      </label>
                    ))}
                  <ProposalSourcePicker
                    projectId={projectId}
                    briefId={briefId}
                    kind="requirement"
                    value={item.requirementIds}
                    onChange={(requirementIds) =>
                      change(item.id, { requirementIds })
                    }
                    disabled={disabled}
                  />
                </div>
              </details>
              <div className="flex flex-wrap items-center gap-3">
                {items.length > 1 && (
                  <label className="flex min-h-10 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={merge.includes(item.id)}
                      onChange={(event) =>
                        setMerge(
                          event.target.checked
                            ? [...merge, item.id]
                            : merge.filter((id) => id !== item.id),
                        )
                      }
                    />
                    Select for merge
                  </label>
                )}
                <button
                  type="button"
                  className="auth-link min-h-10"
                  disabled={items.length >= 100}
                  onClick={() => split(item)}
                >
                  Split deliverable
                </button>
                <button
                  type="button"
                  className="auth-link min-h-10"
                  onClick={() =>
                    onChange(items.filter((row) => row.id !== item.id))
                  }
                >
                  Remove from draft
                </button>
              </div>
            </fieldset>
          ) : (
            <>
              <h3 className="font-medium">{item.title}</h3>
              <p>{designSignoffLabels[item.signoff]}</p>
              {item.description && (
                <p className="whitespace-pre-wrap">{item.description}</p>
              )}
              {Boolean(item.spaces?.length) && (
                <p>{item.spaces?.map((area) => area.path).join(' · ')}</p>
              )}
              {Boolean(item.requirements?.length) && (
                <p>
                  {item.requirements
                    ?.map((req) => `${req.code} ${req.title}`)
                    .join(' · ')}
                </p>
              )}
            </>
          )}
        </article>
      ))}
      {editable && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            disabled={disabled || items.length >= 100}
            onClick={() => onChange([...items, newDeliverable()])}
          >
            Add deliverable
          </Button>
          {picked.length > 1 && (
            <Button
              variant="secondary"
              disabled={disabled || !canMerge}
              onClick={mergeSelected}
            >
              Merge selected
            </Button>
          )}
          {picked.length > 1 && !canMerge && (
            <p className="text-xs">
              Select deliverables with the same sign-off type to merge.
            </p>
          )}
        </div>
      )}
    </section>
  )
}

export function DeliverableScopeChanges({
  previous,
  next,
}: {
  previous: PlannedDeliverable[]
  next: PlannedDeliverable[]
}) {
  const old = new Map(previous.map((item) => [item.id, item]))
  const current = new Set(next.map((item) => item.id))
  const scope = (item: PlannedDeliverable) =>
    JSON.stringify([
      item.title,
      item.description,
      item.signoff,
      [...item.areaIds].sort(),
      [...item.requirementIds].sort(),
    ])
  const added = next.filter((item) => !old.has(item.id))
  const changed = next.filter((item) => {
    const baseline = old.get(item.id)
    return baseline && scope(baseline) !== scope(item)
  })
  const removed = previous.filter((item) => !current.has(item.id))
  if (!added.length && !changed.length && !removed.length) return null
  return (
    <section className={panel} aria-label="Proposed deliverable changes">
      <h2 className="font-semibold">Changes to the agreed deliverables</h2>
      <ul className="space-y-1 text-sm">
        {added.map((item) => (
          <li key={item.id}>Added · {item.title}</li>
        ))}
        {changed.map((item) => (
          <li key={item.id}>Changed · {item.title}</li>
        ))}
        {removed.map((item) => (
          <li key={item.id}>Removed · {item.title}</li>
        ))}
      </ul>
    </section>
  )
}
