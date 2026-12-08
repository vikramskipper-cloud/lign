import { useId, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { planningRpc } from '@/features/planning/queries'
import { Button } from '@/features/planning/PlanningButton'
import { DisciplineChoices } from './DisciplineChoices'
import { currentDisciplines, disciplineNames, STARTING_BRIEFS } from './disciplines'
import { useOrganizationDesignProfile, type DesignProfile } from './designProfile'

function SettingsCard({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return <section className="studio-settings-card">
    <header>
      <h3>{title}</h3>
      <p>{description}</p>
    </header>
    {children}
  </section>
}

function errorMessage(error: unknown, fallback: string) {
  const message = (error as { message?: unknown } | null)?.message
  return typeof message === 'string' ? message : fallback
}

function StudioProfile({ org, profile, refresh }: { org: string; profile: DesignProfile; refresh: () => Promise<unknown> }) {
  const cache = useQueryClient()
  const [draft, setDraft] = useState<{ name: string; expectedName: string }>()
  const name = draft?.name ?? profile.name
  const save = useMutation({
    mutationFn: (input: NonNullable<typeof draft>) => planningRpc('rename_organization', {
      p_organization_id: org,
      p_name: input.name.trim(),
      p_expected_name: input.expectedName,
    }),
    onSuccess: async () => {
      await Promise.all([
        refresh(),
        cache.invalidateQueries({ queryKey: ['organizations'] }),
        cache.invalidateQueries({ queryKey: ['studio-overview'] }),
        cache.invalidateQueries({ queryKey: ['shared-projects'] }),
      ])
      setDraft(undefined)
    },
  })

  return <SettingsCard title="Studio profile" description="Set the studio name your team and collaborators see in LIGN.">
    {profile.canManage ? (
      <form onSubmit={(event) => {
        event.preventDefault()
        if (draft && name.trim() && name.trim() !== profile.name && !save.isPending) save.mutate(draft)
      }}>
        <label className="studio-settings-field">
          <span>Studio display name</span>
          <input className="auth-field" value={name} maxLength={120} required disabled={save.isPending}
            onChange={(event) => {
              save.reset()
              setDraft({ name: event.target.value, expectedName: draft?.expectedName ?? profile.name })
            }} />
        </label>
        <div className="studio-settings-footer">
          {save.isError && <p role="alert" className="studio-settings-error">{errorMessage(save.error, 'Could not save the studio name.')}</p>}
          {save.isSuccess && <p role="status">Studio name saved.</p>}
          <Button type="submit" disabled={!name.trim() || name.trim() === profile.name || save.isPending}>
            {save.isPending ? 'Saving…' : 'Save studio profile'}
          </Button>
        </div>
      </form>
    ) : <p>{profile.name}</p>}
  </SettingsCard>
}

function BriefDefaults({ org, profile, refresh }: { org: string; profile: DesignProfile; refresh: () => Promise<unknown> }) {
  const startingBriefId = useId()
  const [draft, setDraft] = useState<{ disciplines: string[]; startingBrief: string; version: number }>()
  const savedDisciplines = currentDisciplines(profile.disciplines)
  const savedStartingBrief = profile.defaultStartingBrief ?? ''
  const disciplines = draft?.disciplines ?? savedDisciplines
  const startingBrief = draft?.startingBrief ?? savedStartingBrief
  const available = STARTING_BRIEFS.filter(({ id }) => disciplines.includes(id))
  const dirty = disciplines.join(',') !== savedDisciplines.join(',') || startingBrief !== savedStartingBrief
  const save = useMutation({
    mutationFn: (input: NonNullable<typeof draft>) => planningRpc('save_organization_brief_defaults', {
      p_organization_id: org,
      p_disciplines: input.disciplines,
      p_expected_version: input.version,
      p_starting_brief: input.startingBrief || null,
    }),
    onSuccess: async () => {
      await refresh()
      setDraft(undefined)
    },
  })

  function edit(ids: string[], nextStartingBrief: string) {
    save.reset()
    setDraft({
      disciplines: currentDisciplines(ids),
      startingBrief: ids.includes(nextStartingBrief) ? nextStartingBrief : '',
      version: draft?.version ?? profile.version,
    })
  }

  const effectiveBrief = STARTING_BRIEFS.find(({ id }) => id === startingBrief) ?? available[0]
  return <SettingsCard title="Brief defaults" description="Choose the disciplines your studio covers and which brief new projects start with.">
    {profile.canManage ? (
      <form onSubmit={(event) => {
        event.preventDefault()
        if (draft && dirty && !save.isPending) save.mutate(draft)
      }}>
        <DisciplineChoices value={disciplines} onChange={(ids) => edit(ids, startingBrief)} disabled={save.isPending} />
        <div className="studio-settings-field">
          <label htmlFor={startingBriefId}>Default starting brief</label>
          <select id={startingBriefId} className="auth-field" value={startingBrief} disabled={save.isPending}
            onChange={(event) => edit(disciplines, event.target.value)}>
            <option value="">{available[0] ? `Automatic · ${available[0].label}` : 'Automatic'}</option>
            {available.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </div>
        <p>{available.length
          ? 'Project leads can choose a different starting brief for each project.'
          : 'Select Interior design, Architecture, or Landscape design to prefill new projects.'}</p>
        <div className="studio-settings-footer">
          {save.isError && <p role="alert" className="studio-settings-error">{errorMessage(save.error, 'Could not save brief defaults.')}</p>}
          {save.isSuccess && <p role="status">Organisation defaults saved.</p>}
          <Button type="submit" disabled={!dirty || save.isPending}>
            {save.isPending ? 'Saving…' : 'Save organisation defaults'}
          </Button>
        </div>
      </form>
    ) : (
      <div className="studio-settings-summary">
        <p>{disciplineNames(disciplines)}</p>
        <p>Default starting brief · {effectiveBrief?.label ?? 'Choose when creating a project'}</p>
        <p>Your organisation owner or admin manages the default disciplines for new project briefs.</p>
      </div>
    )}
  </SettingsCard>
}

export function Component({ organizationId, embedded = false }: { organizationId?: string; embedded?: boolean } = {}) {
  const { org_id } = useParams()
  const org = organizationId ?? org_id ?? ''
  const profile = useOrganizationDesignProfile(org)
  if (profile.isLoading) return <p className="p-6" role="status">Loading organisation settings…</p>
  if (!profile.data) return <div className="p-6">
    <p role="alert">Organisation settings unavailable.</p>
    <button className="auth-link" onClick={() => void profile.refetch()}>Retry</button>
  </div>

  return <div className={embedded ? 'settings-organisation-panel' : 'lign-warm settings-organisation-panel mx-auto max-w-3xl p-5 md:p-7'}>
    {!embedded && <Link className="auth-link text-sm" to={`/org/${org}/overview`}>← Back to organisation</Link>}
    {embedded ? <h2>Organisation settings</h2> : <h1 className="auth-display text-3xl">Organisation settings</h1>}
    <StudioProfile key={org + '-profile'} org={org} profile={profile.data} refresh={profile.refetch} />
    <BriefDefaults key={org + '-brief'} org={org} profile={profile.data} refresh={profile.refetch} />
  </div>
}
