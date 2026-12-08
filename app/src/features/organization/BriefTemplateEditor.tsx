import { useRef, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Link } from 'react-router'
import { GripVertical, MoreHorizontal, Plus } from 'lucide-react'
import { DialogClose, Modal } from '@/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/dropdown-menu'
import { questionSections, studioTemplateSection } from '@/features/briefs/briefPageModel'
import type { BriefTemplateSection } from '@/features/briefs/model'
import { settingsError, useSettingsGuard } from './SettingsCard'
import type { StudioDiscipline } from './designProfile'
import type { TemplateQuestion } from './OrganizationSettings'

type Versions = { design: number; preferences: number }
type Edit = { question: TemplateQuestion; adding: boolean }
const sections = questionSections.filter(({ id }) => id !== 'design-details')
const nextId = () => 'studio_' + crypto.randomUUID()
const withSection = (question: TemplateQuestion) => ({ ...question, help: question.help ?? '', section: studioTemplateSection(question) })

export function BriefTemplateEditor({ discipline, back, questions, versions, save }: {
  discipline: StudioDiscipline
  back: string
  questions: TemplateQuestion[]
  versions: Versions
  save: (questions: TemplateQuestion[], version: Versions) => Promise<unknown>
}) {
  const [draft, setDraft] = useState<{ questions: TemplateQuestion[]; versions: Versions }>()
  const [edit, setEdit] = useState<Edit>()
  const dragging = useRef<string | null>(null)
  const baseline = questions.map(withSection)
  const fields = draft?.questions ?? baseline
  const dirty = Boolean(draft && JSON.stringify(fields) !== JSON.stringify(baseline))
  const update = useMutation({
    mutationFn: () => save(fields, draft?.versions ?? versions),
    onSuccess: () => setDraft(undefined),
  })
  useSettingsGuard(dirty)
  function change(next: TemplateQuestion[]) {
    update.reset()
    setDraft({ questions: next, versions: draft?.versions ?? versions })
  }
  function move(source: string, section: BriefTemplateSection, before?: string) {
    const item = fields.find(({ id }) => id === source)
    if (!item || source === before || update.isPending) return
    const next = fields.filter(({ id }) => id !== source)
    const index = before ? next.findIndex(({ id }) => id === before) : -1
    next.splice(index < 0 ? next.length : index, 0, { ...item, section })
    change(next)
  }
  function saveQuestion() {
    if (!edit || !edit.question.label.trim()) return
    const question = { ...edit.question, label: edit.question.label.trim(), help: edit.question.help.trim() }
    change(edit.adding ? [...fields, question] : fields.map((field) => field.id === question.id ? question : field))
    setEdit(undefined)
  }

  return <>
    <header className="studio-settings-heading">
      <nav className="studio-brief-crumb" aria-label="Breadcrumb">
        <Link to={back}>Disciplines &amp; briefs</Link><span aria-hidden="true">/</span><span aria-current="page">{discipline.label}</span>
      </nav>
      <h1>{discipline.label} brief</h1>
      <p>{fields.length} {fields.length === 1 ? 'question' : 'questions'}</p>
    </header>
    <div className="studio-brief-sections">
      {sections.map(({ id, label }) => {
        const section = id as BriefTemplateSection
        const items = fields.filter((question) => question.section === section)
        return <section className="studio-brief-section" key={id} aria-labelledby={`template-section-${id}`}>
          <h2 id={`template-section-${id}`}>{label}</h2>
          <ul>
            {items.map((question, index) => <li key={question.id}
              onDragOver={(event) => { if (dragging.current) event.preventDefault() }}
              onDrop={(event) => {
                if (!dragging.current) return
                event.preventDefault()
                move(dragging.current, section, question.id)
                dragging.current = null
              }}>
              <button type="button" className="studio-question-grip" draggable={!update.isPending} disabled={update.isPending}
                aria-label={`Reorder ${question.label}`} title="Drag, or use the Up and Down arrow keys"
                onDragStart={(event) => { dragging.current = question.id; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', question.id) }}
                onDragEnd={() => { dragging.current = null }}
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                  event.preventDefault()
                  if (event.key === 'ArrowUp' && index > 0) move(question.id, section, items[index - 1].id)
                  if (event.key === 'ArrowDown' && index < items.length - 1) move(question.id, section, items[index + 2]?.id)
                }}>
                <GripVertical size={16} aria-hidden="true" />
              </button>
              <div className="studio-question-label"><strong>{question.label}</strong>{question.help && <p>{question.help}</p>}</div>
              <button type="button" className="studio-question-required" role="switch" aria-checked={Boolean(question.required)}
                aria-label={`Required: ${question.label}`} disabled={update.isPending}
                onClick={() => change(fields.map((field) => field.id === question.id ? { ...field, required: !field.required } : field))}>
                <span className="studio-discipline-switch" aria-hidden="true"><span /></span> Required
              </button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" className="workspace-actions-button" aria-label={`Actions for ${question.label}`} disabled={update.isPending}>
                    <MoreHorizontal size={18} aria-hidden="true" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="lign-warm shell-menu" align="end">
                  <DropdownMenuItem onSelect={() => setEdit({ question, adding: false })}>Edit</DropdownMenuItem>
                  <DropdownMenuItem disabled={fields.length >= 20} onSelect={() => {
                    const at = fields.findIndex((field) => field.id === question.id) + 1
                    change([...fields.slice(0, at), { ...question, id: nextId() }, ...fields.slice(at)])
                  }}>Duplicate</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => change(fields.filter((field) => field.id !== question.id))}>Remove</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>)}
          </ul>
          <div className="studio-brief-add-question"
            onDragOver={(event) => { if (dragging.current) event.preventDefault() }}
            onDrop={(event) => {
              if (!dragging.current) return
              event.preventDefault()
              move(dragging.current, section)
              dragging.current = null
            }}>
            <button type="button" className="management-text-button" disabled={update.isPending || fields.length >= 20}
              onClick={() => setEdit({ adding: true, question: { id: nextId(), section, label: '', help: '', required: false } })}>
              <Plus size={15} aria-hidden="true" /> Add question
            </button>
          </div>
        </section>
      })}
    </div>
    {dirty && <div className="studio-settings-footer studio-brief-save">
      <p>Unsaved changes</p>
      {update.isError && <p role="alert" className="studio-settings-error">{settingsError(update.error)}</p>}
      <div>
        <button type="button" className="management-button" disabled={update.isPending}
          onClick={() => { setDraft(undefined); update.reset() }}>Cancel</button>
        <button type="button" className="management-button management-primary" disabled={update.isPending}
          onClick={() => update.mutate()}>{update.isPending ? 'Saving…' : 'Save'}</button>
      </div>
    </div>}
    {edit && <Modal title={edit.adding ? 'Add question' : 'Edit question'} size="sm" onClose={() => setEdit(undefined)}
      footer={<><DialogClose type="button">Cancel</DialogClose>
        <button type="submit" form="edit-template-question" data-modal-primary className="management-button management-primary"
          disabled={!edit.question.label.trim()}>{edit.adding ? 'Add question' : 'Save question'}</button></>}>
      <form id="edit-template-question" className="studio-discipline-form" onSubmit={(event) => { event.preventDefault(); saveQuestion() }}>
        <label>Label<input required maxLength={160} value={edit.question.label}
          onChange={(event) => setEdit({ ...edit, question: { ...edit.question, label: event.target.value } })} /></label>
        <label>Hint<textarea rows={3} maxLength={500} value={edit.question.help}
          onChange={(event) => setEdit({ ...edit, question: { ...edit.question, help: event.target.value } })} /></label>
        <label className="studio-question-modal-required">
          <input type="checkbox" checked={Boolean(edit.question.required)}
            onChange={(event) => setEdit({ ...edit, question: { ...edit.question, required: event.target.checked } })} /> Required
        </label>
      </form>
    </Modal>}
  </>
}
