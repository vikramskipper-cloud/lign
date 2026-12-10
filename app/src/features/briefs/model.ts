import { currentDisciplines, DESIGN_DISCIPLINES, type DesignDiscipline } from '@/features/organization/disciplines'

export type BriefKind = 'mandatory' | 'preference' | 'assumption' | 'question'
export type BriefTemplateSection = 'goals' | 'scope' | 'decision-makers' | 'budget-timing' | 'other-details'
export interface BriefField { id: string; label: string; help: string; answer: string; section?: BriefTemplateSection; required?: boolean }
export interface BriefItem {
  id: string; title: string; detail: string; kind: BriefKind
  priority: 'critical' | 'high' | 'medium' | 'low' | 'informational'
  source: 'client' | 'consultant' | 'internal_team' | 'other'
  areaIds?: string[]; areaSnapshot?: {id:string;path:string;kind?:string}[]
  dependencyIds?: string[]
  acceptance: string; appliesTo: string; ownerProfileId: string; resolution: string
}
export interface BriefDocument {
  approverIds?: string[]
  spaces?: {id:string;parentId:string|null;name:string;path:string;area:number|null;unit:string|null;dimensions:string;notes:string}[]
  referenceSelection?: import('@/features/planning/queries').ReferenceCard[]
  disciplines: string[]; fields: BriefField[]; items: BriefItem[]
  references: { id: string; label: string; url: string }[]
}
const field = (id: string, label: string, help: string): BriefField => ({ id, label, help, answer: '' })
export const CORE_FIELDS = [
  field('objective', 'What should this project achieve?', 'Describe the problem, desired outcome and why it matters.'),
  field('audience', 'Who are we designing for?', 'Users, customers, occupants or the intended audience.'),
  field('deliverables', 'What should we deliver?', 'List the drawings, models, schedules, specifications, samples or handover information expected.'),
  field('scope', 'What is included and excluded?', 'Define the boundaries of the work and any existing work to retain.'),
  field('site_address', 'Site address', 'Confirm the full site address, including the unit or plot number if applicable.'),
  field('budget', 'What budget or cost constraints apply?', 'Include the currency, what the budget covers, and anything not yet agreed.'),
  field('schedule', 'What timing or milestones matter?', 'Target dates, dependencies and any deadlines that are still assumptions.'),
  field('success', 'How will we judge success?', 'Describe the outcomes, references or checks the client and team should agree on.'),
  field('stakeholders', 'Who should contribute and decide?', 'Identify the client decision-makers, team members and consultant reviewers. Assign their project access through Team & access.'),
]
const disciplineQuestions: Record<DesignDiscipline, BriefField[]> = {
  interiors: [
    field('interiors_spaces', 'Spaces and activities', 'Which rooms or zones are included? Describe occupancy, activities, adjacencies, circulation and accessibility needs.'),
    field('interiors_finishes', 'Finishes, furniture and services', 'Capture materials, furniture, lighting, power and building services. Identify what must be retained, approved or sampled.'),
    field('interiors_conditions', 'Existing conditions and fit-out limits', 'Record available surveys, landlord constraints, locations of retained services and limits on alterations.'),
    field('interiors_performance', 'Comfort, maintenance and approvals', 'Identify acoustic, lighting and upkeep expectations, mock-ups or samples, and who signs them off.'),
  ],
  architecture: [
    field('architecture_site', 'Site and context', 'Record the site boundary, topography, access, adjoining uses, climate and known hazards. Link available surveys and site information.'),
    field('architecture_accommodation', 'Accommodation and performance', 'Describe the uses, capacity, relationships between spaces and any agreed performance targets.'),
    field('architecture_approvals', 'Planning, access and approvals', 'Identify authorities, accessibility expectations, planning conditions and the decisions needed before issue.'),
    field('architecture_interfaces', 'Building systems and coordination', 'Identify the structure, services, envelope and external works that need to coordinate, and who owns each interface.'),
  ],
  structures: [
    field('structures_basis', 'Structural design basis', 'Confirm intended uses, load assumptions, performance criteria and who approves the design basis. Identify assumptions still to verify.'),
    field('structures_existing', 'Ground and existing structures', 'List available geotechnical information, surveys, adjacent structures, retained elements and investigations still needed.'),
    field('structures_system', 'Structural system and interfaces', 'Describe the proposed system, grid, spans and constraints. Identify service penetrations and interfaces with architecture and the envelope.'),
    field('structures_verification', 'Reviews, inspections and handover', 'Agree what calculations, coordinated drawings, inspection evidence and sign-offs the project requires, and who reviews them.'),
  ],
  landscaping: [
    field('landscaping_site', 'Site conditions and ecology', 'Record levels, soil, climate, existing trees, services, ecology and items to protect. Identify surveys and seasonal constraints.'),
    field('landscaping_use', 'Outdoor uses and access', 'Describe outdoor activities, pedestrian routes, inclusive access, edges and relationships to buildings and adjacent land.'),
    field('landscaping_water', 'Grading, drainage and irrigation', 'Identify drainage routes, runoff constraints, water supply, irrigation needs and the parties coordinating site levels.'),
    field('landscaping_maintenance', 'Planting, establishment and maintenance', 'Agree planting goals, establishment expectations, maintenance responsibilities and the evidence needed at handover.'),
  ],
  building_services: [
    field('mep_existing', 'Existing services and capacity', 'Record available surveys, utility connections, known capacity limits and equipment or services to retain. Identify what still needs to be verified.'),
    field('mep_mechanical', 'Ventilation and comfort', 'Capture ventilation, heating and cooling needs by space, including operating hours, comfort and noise expectations.'),
    field('mep_electrical', 'Power and lighting', 'Identify equipment and power needs, lighting controls, emergency lighting, and any client or landlord requirements.'),
    field('mep_plumbing', 'Water, drainage and service routes', 'Identify fixtures and equipment, water and drainage connections, service routes and maintenance access. Agree who coordinates openings and interfaces with the structure and interiors.'),
  ],
  construction: [
    field('construction_sequence', 'Buildability, phasing and temporary conditions', 'Identify the build sequence, occupied areas, temporary works interfaces and approvals needed before each phase.'),
    field('construction_logistics', 'Site access and logistics', 'Record access, deliveries, lifting, storage, working hours, site restrictions and interfaces with live operations.'),
    field('construction_packages', 'Work packages and design responsibilities', 'Identify package boundaries, contractor-designed elements, information release dates and responsibility for coordination.'),
    field('construction_quality', 'Quality checks and handover', 'Agree submittals, mock-ups, inspection and test records, hold points, and the information required before handover.'),
  ],
}

export const BRIEF_TEMPLATES = DESIGN_DISCIPLINES.map(({ id, label, description }) => ({
  id, label, description, fields: disciplineQuestions[id],
}))

export function newBriefDocument(
  disciplines: string[] = [],
  questions?: Record<string, Omit<BriefField, 'answer'>[]>,
  currency?: string,
): BriefDocument {
  const selected = [...currentDisciplines(disciplines), ...new Set(disciplines.filter((id) =>
    isCustomDiscipline(id) && Object.hasOwn(questions ?? {}, id),
  ))]
  const fields = [...CORE_FIELDS, ...selected.flatMap((id) =>
    questions?.[id]?.map((question) => ({ ...question, answer: '' })) ??
      disciplineQuestions[id as DesignDiscipline] ?? [],
  )].filter((question, index, all) => all.findIndex(({ id }) => id === question.id) === index)
  return { disciplines: selected, fields: fields.map((question) => currency && question.id === 'budget'
    ? { ...question, help: `Budget currency: ${currency}. Include what the budget covers and anything still to agree.` }
    : { ...question }), items: [], references: [] }
}

const isCustomDiscipline = (id: string) => /^custom_[0-9a-f]{32}$/.test(id)

export function setBriefTemplate(
  document: BriefDocument,
  template: { id: string; fields: BriefField[] },
  selected: boolean,
): BriefDocument {
  const ids = [...currentDisciplines(document.disciplines), ...document.disciplines.filter(isCustomDiscipline)]
  return {
    ...document,
    disciplines: selected ? [...new Set([...ids, template.id])] : ids.filter((id) => id !== template.id),
    fields: selected
      ? [...document.fields, ...template.fields
        .filter((question) => !document.fields.some((existing) => existing.id === question.id))
        .map((question) => ({ ...question }))]
      : document.fields,
  }
}

export const newBriefItem = (): BriefItem => ({ id:crypto.randomUUID(),title:'',detail:'',kind:'mandatory',priority:'medium',source:'client',acceptance:'',appliesTo:'',ownerProfileId:'',resolution:'' })
