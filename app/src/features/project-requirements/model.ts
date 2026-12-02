import type { Area, AreaSnapshot } from '@/features/areas/queries'
export type RequirementStatus = 'draft' | 'active' | 'archived' | 'superseded'
export interface SpaceRequirement {
  id: string
  code: string
  title: string
  status: RequirementStatus
  parent_requirement_id: string | null
  areas: AreaSnapshot[]
}
export interface RequirementMetadata {
  id: string
  description: string | null
  source_ref: string | null
}
export const briefUrl = (id: string) => `/projects/${id}/brief`
export const requirementsUrl = (id: string) => briefUrl(id) + '/requirements'
export const statusLabel = (status: RequirementStatus) =>
  status === 'active' ? 'Active' : status === 'draft' ? 'Draft' : 'Retired'
export function splitRequirementCheck(description: string | null) {
  const text = description ?? '',
    match = /(?:^|\n\n)Acceptance: /.exec(text)
  if (!match) return { before: text, check: '', after: '', found: false }
  const start = match.index + match[0].length,
    rest = text.slice(start),
    end = rest.search(/\n\nAreas at agreement: /)
  return {
    before: text.slice(0, match.index),
    check: (end < 0 ? rest : rest.slice(0, end)).trim(),
    after: end < 0 ? '' : rest.slice(end),
    found: true,
  }
}
export function withRequirementCheck(
  description: string | null,
  check: string,
) {
  const part = splitRequirementCheck(description)
  return [
    part.before,
    check.trim() ? 'Acceptance: ' + check.trim() : '',
    part.after.replace(/^\n\n/, ''),
  ]
    .filter(Boolean)
    .join('\n\n')
}
export function ownRequirements(rows: SpaceRequirement[], space: string) {
  return rows.filter((r) =>
    space === 'project' ? !r.areas.length : r.areas.some((a) => a.id === space),
  )
}
export function ancestorSpaces(areas: Area[], space: string) {
  const result: Area[] = [],
    seen = new Set<string>()
  let current = areas.find((a) => a.id === space)
  while (current?.parent_area_id && !seen.has(current.parent_area_id)) {
    seen.add(current.parent_area_id)
    const parent = areas.find((a) => a.id === current!.parent_area_id)
    if (!parent) break
    result.push(parent)
    current = parent
  }
  return result
}
export function inheritedSource(
  row: SpaceRequirement,
  areas: Area[],
  space: string,
) {
  if (!row.areas.length) return { id: 'project', name: 'Whole project' }
  const parent = ancestorSpaces(areas, space).find((a) =>
    row.areas.some((x) => x.id === a.id),
  )
  return parent ? { id: parent.id, name: parent.name } : null
}
export function orderedChildren(
  areas: Area[],
  parent: string | null,
  order: string[],
) {
  return areas
    .filter((a) => !a.archived && a.parent_area_id === parent)
    .sort((a, b) => {
      const ai = order.indexOf(a.id),
        bi = order.indexOf(b.id)
      return (
        (ai < 0 ? Number.MAX_SAFE_INTEGER : ai) -
          (bi < 0 ? Number.MAX_SAFE_INTEGER : bi) ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id)
      )
    })
}
