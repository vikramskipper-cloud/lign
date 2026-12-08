import { DESIGN_DISCIPLINES, type DesignDiscipline } from '@/features/organization/disciplines'

const examples: Record<DesignDiscipline, { title: string; check: string }> = {
  interiors: {
    title: 'Keep the main circulation route clear of furniture and joinery.',
    check: 'Dimension the agreed clear widths on the furniture plan and verify them at fit-out inspection.',
  },
  architecture: {
    title: 'Provide a continuous accessible route from the site entrance to the main occupied spaces.',
    check: 'Review the route on the coordinated plans and sections against the agreed accessibility criteria.',
  },
  structures: {
    title: 'Coordinate service openings with the structural framing.',
    check: 'Compare the opening schedule with the coordinated structural drawings and record structural engineer approval before issue.',
  },
  landscaping: {
    title: 'Direct runoff away from entrances and accessible paths.',
    check: 'Review grading and drainage drawings at the entrances and verify the finished levels during the site inspection.',
  },
  building_services: {
    title: 'Keep service routes and maintenance access clear of structure and joinery.',
    check: 'Review the coordinated services drawings and sections for clashes and access clearances. Record the building-services reviewer’s confirmation before issue.',
  },
  construction: {
    title: 'Keep the agreed access route open during each occupied-site phase.',
    check: 'Review the phasing plan and record a site walk before each changeover.',
  },
}

export function requirementExamples(disciplines: readonly string[] = []) {
  return DESIGN_DISCIPLINES.filter(({ id }) => disciplines.includes(id))
    .map(({ id, label }) => ({ id, label, ...examples[id] }))
}
