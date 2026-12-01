import { useState } from 'react'
import { toast } from 'sonner'
import { ItemCard } from './ClarifyRequirementsStep'
import type { BriefDocument, BriefItem } from './model'
import type { ProjectBriefData } from './queries'
export default function BriefRequirementList({
  document,
  data,
  projectId,
  canEdit,
  busy,
  change,
  remove,
  save,
  hasAreas,
}: {
  document: BriefDocument
  data: ProjectBriefData
  projectId: string
  canEdit: boolean
  busy: boolean
  change: (id: string, patch: Partial<BriefItem>) => void
  remove: (id: string) => void
  save: () => void
  hasAreas: boolean
}) {
  const [expanded, setExpanded] = useState<string | null>(null)
  return (
    <div className="brief-item-list">
      {document.items
        .filter((i) => i.kind !== 'question')
        .map((item) => (
          <div key={item.id} className="brief-item-row">
            <div className="brief-card-heading">
              <span className="brief-muted">
                {item.kind === 'mandatory'
                  ? 'Requirement'
                  : item.kind === 'preference'
                    ? 'Preference'
                    : 'Assumption'}
              </span>
              <span
                className={
                  item.title.trim() &&
                  (!['mandatory', 'preference'].includes(item.kind) ||
                    item.acceptance.trim())
                    ? 'brief-success'
                    : 'brief-link'
                }
              >
                {item.title.trim() &&
                (!['mandatory', 'preference'].includes(item.kind) ||
                  item.acceptance.trim())
                  ? 'Ready'
                  : 'Needs a check'}
              </span>
            </div>
            {canEdit ? (
              <>
                <label htmlFor={'item-title-' + item.id}>Requirement</label>
                <input
                  id={'item-title-' + item.id}
                  value={item.title}
                  maxLength={200}
                  disabled={busy}
                  onChange={(e) => change(item.id, { title: e.target.value })}
                  onBlur={save}
                />
                {['mandatory', 'preference'].includes(item.kind) && (
                  <div>
                    <label htmlFor={'item-acceptance-' + item.id}>
                      How will we check this?
                    </label>
                    <textarea
                      id={'item-acceptance-' + item.id}
                      maxLength={3000}
                      value={item.acceptance}
                      disabled={busy}
                      onChange={(e) =>
                        change(item.id, { acceptance: e.target.value })
                      }
                      onBlur={save}
                    />
                  </div>
                )}
              </>
            ) : (
              <>
                <h3>{item.title}</h3>
                {item.acceptance && <p>{item.acceptance}</p>}
              </>
            )}
            <button
              className="brief-link"
              onClick={() =>
                setExpanded((v) => (v === item.id ? null : item.id))
              }
              aria-expanded={expanded === item.id}
            >
              Details and responsibility
            </button>
            {expanded === item.id && (
              <ItemCard
                items={document.items}
                item={item}
                index={document.items.indexOf(item)}
                projectId={projectId}
                owners={data.owners}
                canEdit={canEdit}
                busy={busy}
                open
                onOpen={() => {}}
                change={(patch) => {
                  if (
                    patch.kind &&
                    !['mandatory', 'preference'].includes(patch.kind) &&
                    document.items.some((i) =>
                      i.dependencyIds?.includes(item.id),
                    )
                  ) {
                    toast.error(
                      'Remove dependencies before changing this item’s kind.',
                    )
                    return
                  }
                  change(item.id, patch)
                }}
                remove={() => remove(item.id)}
                scope={
                  item.areaIds?.length ? 'Selected spaces' : 'Whole project'
                }
                hasAreas={hasAreas}
              />
            )}
          </div>
        ))}
    </div>
  )
}
