import { useId, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Check } from 'lucide-react'
import { planningRpc } from '@/features/planning/queries'
import { BriefQuestion } from '@/features/briefs/BriefQuestion'
import { BRIEF_TEMPLATES, type BriefField } from '@/features/briefs/model'
import { currentDisciplines, DESIGN_DISCIPLINES } from './disciplines'
import { useOrganizationDesignProfile, type DesignProfile } from './designProfile'
import { useStudioPreferences, type StudioPreferences } from './preferences'
import { SettingsCard, settingsError, useSettingsGuard } from './SettingsCard'
import '@/features/briefs/brief-page.css'

function Editor({ org, design, studio, refreshDesign, refreshStudio }: {
  org: string
  design: DesignProfile
  studio: StudioPreferences
  refreshDesign: () => Promise<unknown>
  refreshStudio: () => Promise<unknown>
}) {
  const group = useId()
  const [draft, setDraft] = useState<{ ids: string[]; starting: string | null; version: number }>()
  const [editing, setEditing] = useState<string>()
  const [questions, setQuestions] = useState<BriefField[]>()
  const savedIds = currentDisciplines(design.disciplines)
  const ids = draft?.ids ?? savedIds
  const starting = draft ? draft.starting : design.defaultStartingBrief
  const selected = starting ?? ids[0]
  const dirty = ids.join(',') !== savedIds.join(',') || starting !== design.defaultStartingBrief
  const template = BRIEF_TEMPLATES.find(({ id }) => id === editing)
  const baseline = template ? studio.questions[template.id] ?? template.fields : []
  const fields = questions ?? baseline.map((question) => ({ ...question, answer: '' }))
  const templateDirty = Boolean(questions && JSON.stringify(fields) !== JSON.stringify(baseline.map((question) => ({ ...question, answer: '' }))))
  useSettingsGuard(dirty || templateDirty)

  const saveDisciplines = useMutation({
    mutationFn: () => planningRpc('save_organization_brief_defaults', {
      p_organization_id: org, p_disciplines: ids, p_expected_version: draft?.version, p_starting_brief: starting,
    }),
    onSuccess: async () => { await refreshDesign(); setDraft(undefined); toast.success('Saved') },
  })
  const saveTemplate = useMutation({
    mutationFn: () => planningRpc('save_organization_preferences', {
      p_org: org, p_section: 'questions', p_expected: studio.version,
      p_value: { discipline: editing, questions: fields.map(({ id, help, label }) => ({ id, help, label })) },
    }),
    onSuccess: async () => { await refreshStudio(); setQuestions(undefined); setEditing(undefined); toast.success('Saved') },
  })
  const busy = saveDisciplines.isPending || saveTemplate.isPending

  function edit(next: string[], defaultId: string | null) {
    saveDisciplines.reset()
    setDraft({ ids: currentDisciplines(next), starting: next.includes(defaultId ?? '') ? defaultId : null,
      version: draft?.version ?? design.version })
  }

  function reorder(source: string, target?: string) {
    if (!target || source === target) return
    const from = fields.findIndex(({ id }) => id === source)
    const to = fields.findIndex(({ id }) => id === target)
    if (from < 0 || to < 0) return
    const next = [...fields]
    next.splice(to, 0, ...next.splice(from, 1))
    setQuestions(next)
  }

  return <>
    <SettingsCard title="Disciplines" description="Choose which disciplines are available when creating a project."
      dirty={dirty} busy={busy} save={design.canManage ? () => { if (ids.length) saveDisciplines.mutate() } : undefined}
      cancel={() => { setDraft(undefined); saveDisciplines.reset() }}>
      <div className="studio-discipline-grid">
        {DESIGN_DISCIPLINES.map(({ id, label, description }) => {
          const checked = ids.includes(id)
          return <div className="studio-discipline" data-selected={checked} key={id}>
            <label className="studio-discipline-choice">
              <input type="checkbox" checked={checked} disabled={!design.canManage || busy} aria-label={label}
                onChange={() => edit(checked ? ids.filter((entry) => entry !== id) : [...ids, id], starting)} />
              <strong>{label}</strong>
              <span>{description}</span>
              <small>Template</small>
              {checked && <Check size={16} aria-hidden="true" />}
            </label>
            {checked && <label className="studio-discipline-default">
              <input type="radio" name={group} checked={selected === id} disabled={!design.canManage || busy}
                aria-label={`Default for new projects: ${label}`} onChange={() => edit(ids, id)} />
              Default for new projects
            </label>}
          </div>
        })}
      </div>
      {dirty && !ids.length && <p role="alert" className="studio-settings-error">Select at least one discipline.</p>}
      {saveDisciplines.isError && <p role="alert" className="studio-settings-error">{settingsError(saveDisciplines.error)}</p>}
    </SettingsCard>

    <SettingsCard title="Brief templates" description="Set the questions new briefs start with for each discipline."
      dirty={templateDirty} busy={busy} save={editing ? () => { if (fields.every((field) => field.label.trim())) saveTemplate.mutate() } : undefined}
      cancel={() => { setEditing(undefined); setQuestions(undefined); saveTemplate.reset() }}>
      {template ? <div className="studio-template-editor">
        <div className="studio-template-row">
          <strong>{template.label}</strong>
          <button type="button" className="management-text-button" disabled={templateDirty || busy} onClick={() => setEditing(undefined)}>Close editor</button>
        </div>
        <fieldset disabled={busy}>
          {fields.map((field, index) => <BriefQuestion key={field.id}
            field={field} editable customising templateOnly count={0}
            change={(patch) => setQuestions(fields.map((item) => item.id === field.id ? { ...item, ...patch } : item))}
            remove={() => setQuestions(fields.filter((item) => item.id !== field.id))}
            move={(direction) => reorder(field.id, fields[index + direction]?.id)}
            drop={(source) => reorder(source, field.id)} ask={() => {}} save={() => {}} />)}
        </fieldset>
        <button type="button" className="management-text-button" disabled={busy || fields.length >= 20}
          onClick={() => setQuestions([...fields, { id: 'studio_' + crypto.randomUUID(), label: '', help: '', answer: '' }])}>Add question</button>
        {fields.some((field) => !field.label.trim()) && <p className="studio-settings-error" role="alert">Enter a label for each question.</p>}
        {saveTemplate.isError && <p role="alert" className="studio-settings-error">{settingsError(saveTemplate.error)}</p>}
      </div> : savedIds.length ? <ul className="studio-template-list">
        {BRIEF_TEMPLATES.filter(({ id }) => savedIds.includes(id)).map(({ id, label }) => <li className="studio-template-row" key={id}>
          <span>{label}</span>{design.canManage && <button type="button" className="management-text-button"
            aria-label={`Edit questions for ${label}`} onClick={() => { saveTemplate.reset(); setEditing(id) }}>Edit questions</button>}
        </li>)}
      </ul> : <p>Select a discipline to edit its template.</p>}
    </SettingsCard>
  </>
}

export function Component({ organizationId: org }: { organizationId: string }) {
  const design = useOrganizationDesignProfile(org)
  const studio = useStudioPreferences(org)
  if (design.isPending || studio.isPending) return <p role="status">Loading brief defaults…</p>
  if (!design.data || !studio.data) return <p role="alert">Brief defaults unavailable. <button onClick={() => { void design.refetch(); void studio.refetch() }}>Retry</button></p>
  return <Editor key={org} org={org} design={design.data} studio={studio.data}
    refreshDesign={design.refetch} refreshStudio={studio.refetch} />
}
