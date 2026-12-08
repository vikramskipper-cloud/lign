export const DESIGN_DISCIPLINES = [
  { id: 'interiors', label: 'Interior design', description: 'Space planning, finishes, lighting and fit-out', startingBrief: true },
  { id: 'architecture', label: 'Architecture', description: 'Site, building design, access and performance', startingBrief: true },
  { id: 'landscaping', label: 'Landscape design', description: 'Outdoor spaces, planting, grading and drainage', startingBrief: true },
  { id: 'structures', label: 'Structural engineering', description: 'Structural systems, constraints and coordination', startingBrief: false },
  { id: 'building_services', label: 'Building services (MEP)', description: 'Mechanical, electrical and plumbing systems', startingBrief: false },
  { id: 'construction', label: 'Construction coordination', description: 'Buildability, contractor drawings, sequencing and handover', startingBrief: false },
] as const

export type DesignDiscipline = (typeof DESIGN_DISCIPLINES)[number]['id']
export const STARTING_BRIEFS = DESIGN_DISCIPLINES.filter((discipline) => discipline.startingBrief)

export function currentDisciplines(ids: readonly string[] = []): DesignDiscipline[] {
  return DESIGN_DISCIPLINES.filter(({ id }) => ids.includes(id)).map(({ id }) => id)
}

export function disciplineNames(ids: string[]) {
  return DESIGN_DISCIPLINES.filter(({ id }) => ids.includes(id))
    .map(({ label }) => label).join(', ') || 'No default disciplines'
}
