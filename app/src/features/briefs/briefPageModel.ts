import { BRIEF_TEMPLATES, type BriefField } from './model'
import type { ProjectBriefData } from './queries'
export const questionSections = [
  { id: 'goals', label: 'Goals', ids: ['objective', 'deliverables'] },
  { id: 'scope', label: 'Scope', ids: ['scope', 'site_address'] },
  { id: 'decision-makers', label: 'Decision makers', ids: ['stakeholders'] },
  {
    id: 'budget-timing',
    label: 'Budget & timing',
    ids: ['budget', 'schedule'],
  },
  { id: 'design-details', label: 'Design details', ids: BRIEF_TEMPLATES.flatMap((template) => template.fields.map((field) => field.id)) },
  { id: 'other-details', label: 'Other details', ids: [] },
]
export const isRequiredQuestion = (id: string, required?: boolean) =>
  required === true || ['objective', 'deliverables'].includes(id)
export function sectionForQuestion(id: string, section?: BriefField['section']) {
  if (section) return section
  if (id.startsWith('studio_')) return 'design-details'
  return (
    questionSections.find(
      (s) => s.ids.includes(id) || id.startsWith(s.id + '-'),
    )?.id ?? 'other-details'
  )
}
export function studioTemplateSection(field: Pick<BriefField, 'id' | 'section'>): NonNullable<BriefField['section']> {
  const section = sectionForQuestion(field.id, field.section)
  return section === 'design-details' ? 'other-details' : section as NonNullable<BriefField['section']>
}
export function questionProgress(fields: BriefField[], section: string) {
  const questions = fields.filter((f) => sectionForQuestion(f.id, f.section) === section)
  return {
    answered: questions.filter((f) => f.answer.trim()).length,
    total: questions.length,
  }
}
// Clarifications remain append-only brief notes. A small envelope provides grouping
// and resolution without changing note storage, author permissions or revision data.
const prefix = 'LIGN_BRIEF_THREAD_V1\n'
type Note = ProjectBriefData['notes'][number]
interface NoteMeta {
  message?: boolean
  questionId?: string
  parentId?: string
  resolves?: string
  text: string
}
export function encodeBriefNote(meta: NoteMeta) {
  return prefix + JSON.stringify(meta)
}
export function decodeBriefNote(note: Note): Note & NoteMeta {
  if (note.body.startsWith(prefix)) {
    try {
      const value = JSON.parse(note.body.slice(prefix.length))
      if (
        typeof value.text === 'string' &&
        ['questionId', 'parentId', 'resolves'].every(
          (k) => value[k] === undefined || typeof value[k] === 'string',
        )
      )
        return {
          ...note,
          text: value.text,
          questionId: value.questionId,
          parentId: value.parentId,
          resolves: value.resolves,
          message: value.message === true,
        }
    } catch {
      /* Old or malformed notes remain readable. */
    }
  }
  return { ...note, text: note.body }
}
export function clarificationThreads(notes: Note[]) {
  const decoded = notes
    .map(decodeBriefNote)
    .sort(
      (a, b) =>
        a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id),
    )
  return decoded
    .filter((n) => !n.parentId && !n.resolves && !n.message)
    .map((root) => ({
      ...root,
      replies: decoded.filter((n) => n.parentId === root.id),
      resolution: decoded.find((n) => n.resolves === root.id),
    }))
}
