import { useState, type FormEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Link } from 'react-router'
import { Pencil, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { Modal, DialogClose } from '@/ui/dialog'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/tooltip'
import { planningRpc } from '@/features/planning/queries'
import { studioTemplateSection } from '@/features/briefs/briefPageModel'
import { BRIEF_TEMPLATES, type BriefField } from '@/features/briefs/model'
import { studioDisciplines, useOrganizationDesignProfile, type DesignProfile, type StudioDiscipline } from './designProfile'
import { useStudioPreferences, type StudioPreferences } from './preferences'
import { settingsError } from './SettingsCard'
import { BriefTemplateEditor } from './BriefTemplateEditor'
import './disciplines-settings.css'

export type TemplateQuestion = Omit<BriefField, 'answer'>
type Changes = {
  p_enabled?: string[]
  p_default?: string
  p_new?: StudioDiscipline
  p_template?: { discipline: string; questions: TemplateQuestion[] }
}

function savedQuestions(studio: StudioPreferences, id: string): TemplateQuestion[] {
  return studio.questions[id] ?? BRIEF_TEMPLATES.find((template) => template.id === id)?.fields.map(({ id, label, help }) => ({ id, label, help })) ?? []
}

function List({ org, profile, studio, save }: {
  org: string
  profile: DesignProfile
  studio: StudioPreferences
  save: (changes: Changes) => Promise<unknown>
}) {
  const { catalog, active, defaultId } = studioDisciplines(profile)
  const ids = active.map(({ id }) => id)
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [source, setSource] = useState('')
  const update = useMutation({ mutationFn: (changes: Changes) => save(changes) })
  const create = useMutation({
    mutationFn: () => {
      const id = 'custom_' + crypto.randomUUID().replaceAll('-', '')
      return save({
        p_new: { id, label: name.trim(), description: description.trim() },
        p_enabled: [...ids, id],
        p_default: defaultId,
        p_template: { discipline: id, questions: source ? savedQuestions(studio, source).map((question) => ({
          ...question, id: 'studio_' + crypto.randomUUID(), section: studioTemplateSection(question),
        })) : [] },
      })
    },
    onSuccess: () => setAdding(false),
  })
  function openAdd() {
    setName('')
    setDescription('')
    setSource('')
    create.reset()
    setAdding(true)
  }

  const busy = update.isPending || create.isPending
  return <>
    <header className="studio-settings-heading">
      <div className="workspace-settings-heading-row">
        <h1>Disciplines &amp; briefs</h1>
        {profile.canManage && <button type="button" className="management-button workspace-settings-new" onClick={openAdd} disabled={busy}>
          <Plus size={16} aria-hidden="true" /> Add discipline
        </button>}
      </div>
      <p>Pick the disciplines your studio works in. Each one has a starting brief you can edit.</p>
    </header>
    <section className="studio-discipline-list" aria-label="Disciplines">
      <div className="studio-discipline-list-header">
        <strong>{ids.length} of {catalog.length} in use</strong>
        <span>Only disciplines in use appear in New project</span>
      </div>
      {catalog.map(({ id, label, description }) => {
        const enabled = ids.includes(id)
        const last = enabled && ids.length === 1
        const switchButton = <button
          type="button"
          className="studio-discipline-switch"
          role="switch"
          aria-label={`Use ${label}`}
          aria-checked={enabled}
          aria-disabled={last || undefined}
          disabled={!profile.canManage || busy}
          onClick={() => {
            if (last) return
            const next = catalog.map((discipline) => discipline.id)
              .filter((entry) => entry === id ? !enabled : ids.includes(entry))
            update.mutate({ p_enabled: next, p_default: next.includes(defaultId) ? defaultId : next[0] })
          }}
        ><span /></button>
        return <div className="studio-discipline-list-row" key={id} data-enabled={enabled}>
          {last && profile.canManage ? <Tooltip>
            <TooltipTrigger asChild>{switchButton}</TooltipTrigger>
            <TooltipContent>Keep at least one discipline</TooltipContent>
          </Tooltip> : switchButton}
          <div className="studio-discipline-label">
            <div><strong>{label}</strong>{id === defaultId && <span className="studio-discipline-default-pill">Default</span>}</div>
            {description && <p>{description}</p>}
          </div>
          {enabled && profile.canManage && <div className="studio-discipline-actions">
            {id !== defaultId && <button type="button" className="studio-discipline-default-action" disabled={busy}
              onClick={() => update.mutate({ p_enabled: ids, p_default: id })}>Set as default</button>}
            <Link className="management-button studio-edit-brief"
              to={`/settings/disciplines/${id}/brief?org=${org}`} aria-label={`Edit brief for ${label}`}
              aria-disabled={busy || undefined} onClick={(event) => { if (busy) event.preventDefault() }}>
              <Pencil size={14} aria-hidden="true" /> Edit brief
            </Link>
          </div>}
        </div>
      })}
    </section>
    {update.isError && <p role="alert" className="studio-settings-error">{settingsError(update.error)}</p>}
    <p className="studio-discipline-note">The default discipline is preselected in New project. Changing a starting brief only affects new projects; existing briefs keep their questions.</p>
    {adding && <Modal title="Add discipline" size="md" onClose={() => setAdding(false)} dismissDisabled={create.isPending}
      footer={<><DialogClose type="button" disabled={create.isPending}>Cancel</DialogClose>
        <button className="management-button management-primary" data-modal-primary form="add-discipline" type="submit"
          disabled={!name.trim() || create.isPending}>{create.isPending ? 'Adding…' : 'Add discipline'}</button></>}>
      <form id="add-discipline" className="studio-discipline-form" onSubmit={(event: FormEvent) => { event.preventDefault(); if (!busy && name.trim()) create.mutate() }}>
        <label>Name<input autoFocus required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Short description<input maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
        <label>Start from<select aria-label="Start from" value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">Blank</option>
          {catalog.map(({ id, label }) => <option key={id} value={id}>Copy of {label}</option>)}
        </select></label>
        {create.isError && <p role="alert" className="studio-settings-error">{settingsError(create.error)}</p>}
      </form>
    </Modal>}
  </>
}

export function Component({ organizationId: org, disciplineId }: { organizationId: string; disciplineId?: string }) {
  const design = useOrganizationDesignProfile(org)
  const studio = useStudioPreferences(org)
  if (design.isPending || studio.isPending) return <p role="status">Loading disciplines…</p>
  if (!design.data || !studio.data) return <p role="alert">Disciplines unavailable. <button onClick={() => { void design.refetch(); void studio.refetch() }}>Retry</button></p>
  const profile = design.data
  const preferences = studio.data
  const back = `/settings/disciplines?org=${org}`
  const { active, defaultId } = studioDisciplines(profile)
  const current = active.find(({ id }) => id === disciplineId)
  const refresh = () => Promise.all([design.refetch(), studio.refetch()])

  async function save(changes: Changes, versions = { design: profile.version, preferences: preferences.version }) {
    try {
      await planningRpc('save_studio_disciplines', {
        p_org: org, p_expected_design: versions.design, p_expected_preferences: versions.preferences, ...changes,
      })
      await refresh()
      toast.success('Saved')
    } catch (error) {
      if ((error as { code?: string }).code === 'PT409') await refresh()
      throw error
    }
  }

  if (disciplineId) {
    if (!current || !profile.canManage) return <>
      <header className="studio-settings-heading"><h1>Brief template unavailable</h1></header>
      <Link className="management-text-button" to={back}>Disciplines &amp; briefs</Link>
    </>
    return <BriefTemplateEditor key={`${org}:${current.id}`}
      discipline={current} back={back} questions={savedQuestions(preferences, current.id)}
      versions={{ design: profile.version, preferences: preferences.version }}
      save={(questions, versions) => save({
        ...(!profile.disciplines.length ? { p_enabled: active.map(({ id }) => id), p_default: defaultId } : {}),
        p_template: { discipline: current.id, questions },
      }, versions)} />
  }

  return <List key={org} org={org} profile={profile} studio={preferences} save={save} />
}
