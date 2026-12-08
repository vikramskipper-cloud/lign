import { useEffect, useId, useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { planningRpc } from '@/features/planning/queries'
import { defaultRegional, studioLogo, useStudioPreferences, type RegionalDefaults, type StudioPreferences } from './preferences'
import { SettingsCard, SettingsRow, settingsError, useSettingsGuard } from './SettingsCard'
import { SettingsPicker } from './SettingsPicker'
import { StudioDangerZone } from './StudioDangerZone'
import { StudioLogoPicker, uploadStudioLogo } from './StudioLogoPicker'

import { currencyChoices, zoneChoices } from './regionalChoices'

function websiteUrl(value: string) {
  const clean = value.trim()
  return !clean || /^[a-z][a-z0-9+.-]*:\/\//i.test(clean) ? clean : 'https://' + clean
}

type ProfileDraft = { name: string; website: string; logoPath: string | null; logo?: File }

function Editor({ org, data, refresh }: { org: string; data: StudioPreferences; refresh: () => Promise<unknown> }) {
  const cache = useQueryClient()
  const [profileDraft, setProfile] = useState<ProfileDraft>()
  const [regionalDraft, setRegional] = useState<Pick<RegionalDefaults, 'timeZone' | 'currency'>>()
  const [preview, setPreview] = useState<string>()
  const [uploadProgress, setUploadProgress] = useState<number | null>(null)
  const id = useId()
  const savedProfile: ProfileDraft = { name: data.name, website: data.website ?? '', logoPath: data.logoPath }
  const profile = profileDraft ?? savedProfile
  const savedRegion = { ...defaultRegional, ...data.regional }
  const region = regionalDraft ?? savedRegion
  const profileDirty = Boolean(profile.logo || profile.name !== savedProfile.name || websiteUrl(profile.website) !== savedProfile.website || profile.logoPath !== savedProfile.logoPath)
  const regionDirty = savedRegion.currency !== region.currency || savedRegion.timeZone !== region.timeZone
  useSettingsGuard(profileDirty || regionDirty)
  const timezones = useMemo(() => zoneChoices(savedRegion.timeZone), [savedRegion.timeZone])
  const availableCurrencies = currencyChoices(region.currency)

  useEffect(() => {
    if (!profile.logo) { setPreview(undefined); return }
    const url = URL.createObjectURL(profile.logo)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [profile.logo])

  const saveProfile = useMutation({
    mutationFn: async () => {
      let path = profile.logoPath
      if (profile.logo) {
        setUploadProgress(0)
        path = await uploadStudioLogo(org, profile.logo, setUploadProgress)
        setUploadProgress(100)
      }
      await planningRpc('save_organization_preferences', {
        p_org: org, p_section: 'profile', p_expected: data.version,
        p_value: { name: profile.name, website: websiteUrl(profile.website), logoPath: path },
      })
    },
    onSuccess: async () => {
      await Promise.all([
        refresh(),
        cache.invalidateQueries({ queryKey: ['organizations'] }),
        cache.invalidateQueries({ queryKey: ['organization-design-profile'] }),
        cache.invalidateQueries({ queryKey: ['project-studio-brand'] }),
      ])
      setProfile(undefined)
      toast.success('Saved')
    },
    onSettled: () => setUploadProgress(null),
  })
  const saveRegion = useMutation({
    mutationFn: () => planningRpc('save_organization_preferences', {
      p_org: org, p_section: 'regional', p_expected: data.version,
      p_value: { timeZone: region.timeZone, currency: region.currency },
    }),
    onSuccess: async () => {
      await refresh()
      setRegional(undefined)
      toast.success('Saved')
    },
  })

  const busy = saveProfile.isPending || saveRegion.isPending
  const logo = preview ?? studioLogo(profile.logoPath)
  const editProfile = (values: Partial<ProfileDraft>) => { saveProfile.reset(); setProfile({ ...profile, ...values }) }
  const editRegion = (values: Partial<typeof region>) => { saveRegion.reset(); setRegional({ ...region, ...values }) }

  return <>
    <SettingsCard title="Studio profile" description="How your studio appears in LIGN and on client invitations."
      dirty={profileDirty} busy={busy} save={data.canManage ? () => saveProfile.mutate() : undefined}
      cancel={() => { setProfile(undefined); saveProfile.reset() }}>
      <SettingsRow label="Logo" hint="Square, at least 256 × 256 px. Shown to clients.">
        <StudioLogoPicker logo={logo} name={profile.name} editable={data.canManage} disabled={busy} progress={uploadProgress}
          choose={(file) => editProfile({ logo: file })} remove={() => editProfile({ logo: undefined, logoPath: null })} />
      </SettingsRow>
      <SettingsRow label="Studio name" htmlFor={id + '-name'} hint="Visible to your team and clients.">
        <input id={id + '-name'} className="auth-field" required maxLength={120} value={profile.name}
          disabled={!data.canManage || busy} onChange={(event) => editProfile({ name: event.target.value })} />
      </SettingsRow>
      <SettingsRow label="Website" htmlFor={id + '-website'} hint="Optional. Linked from client emails.">
        <input id={id + '-website'} className="auth-field" inputMode="url" maxLength={300} value={profile.website}
          disabled={!data.canManage || busy} placeholder="yourstudio.com" onChange={(event) => editProfile({ website: event.target.value })} />
        {saveProfile.isError && <p className="studio-settings-error" role="alert">{settingsError(saveProfile.error)}</p>}
      </SettingsRow>
    </SettingsCard>
    <SettingsCard title="Defaults" description="Used for new projects. You can change them per project."
      dirty={regionDirty} busy={busy} save={data.canManage ? () => saveRegion.mutate() : undefined}
      cancel={() => { setRegional(undefined); saveRegion.reset() }}>
      <SettingsRow label="Time zone" htmlFor={id + '-zone'} hint="For deadlines, reminders and email times.">
        <SettingsPicker id={id + '-zone'} label="Time zone" value={region.timeZone} disabled={!data.canManage || busy}
          choices={timezones} onChange={(timeZone) => editRegion({ timeZone })} />
      </SettingsRow>
      <SettingsRow label="Currency" htmlFor={id + '-currency'} hint="For budgets in briefs.">
        <SettingsPicker id={id + '-currency'} label="Currency" value={region.currency} disabled={!data.canManage || busy}
          choices={availableCurrencies} onChange={(currency) => editRegion({ currency })} />
        {saveRegion.isError && <p className="studio-settings-error" role="alert">{settingsError(saveRegion.error)}</p>}
      </SettingsRow>
    </SettingsCard>
    {data.isOwner && <StudioDangerZone org={org} name={data.name} requested={data.deletionRequested} onChange={refresh} />}
  </>
}

export default function GeneralSettings({ org }: { org: string }) {
  const query = useStudioPreferences(org)
  if (query.isPending) return <p role="status">Loading studio settings…</p>
  if (!query.data) return <p role="alert">Studio settings unavailable. <button onClick={() => void query.refetch()}>Retry</button></p>
  return <Editor key={org} org={org} data={query.data} refresh={query.refetch} />
}
