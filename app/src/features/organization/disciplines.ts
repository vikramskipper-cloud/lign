export const DESIGN_DISCIPLINES = [
  { id: 'interiors', label: 'Interiors', description: 'Space planning, finishes, lighting and fit-out' },
  { id: 'architecture', label: 'Architecture', description: 'Site, building design, access and performance' },
  { id: 'structures', label: 'Structures', description: 'Structural systems, constraints and coordination' },
  { id: 'landscaping', label: 'Landscaping', description: 'Outdoor spaces, planting, grading and drainage' },
  { id: 'construction', label: 'Construction design', description: 'Buildability, sequencing and site coordination' },
] as const

export type DesignDiscipline = (typeof DESIGN_DISCIPLINES)[number]['id']

export function currentDisciplines(ids: readonly string[] = []): DesignDiscipline[] {
  return DESIGN_DISCIPLINES.filter(({ id }) => ids.includes(id)).map(({ id }) => id)
}

export function disciplineNames(ids: string[]) {
  return DESIGN_DISCIPLINES.filter(({ id }) => ids.includes(id))
    .map(({ label }) => label).join(', ') || 'No default disciplines'
}
