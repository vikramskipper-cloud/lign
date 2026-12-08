import { useEffect, useId, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { planningRpc } from '@/features/planning/queries'
import { supabase } from '@/lib/supabase'
import { defaultRegional, studioLogo, useStudioPreferences, type RegionalDefaults, type StudioPreferences } from './preferences'
import { SettingsCard, settingsError, useSettingsGuard } from './SettingsCard'
import { StudioDangerZone } from './StudioDangerZone'

const currencies = ['USD', 'INR', 'AED', 'GBP', 'SGD', 'EUR', 'AUD', 'CAD', 'CHF', 'HKD', 'JPY', 'NZD', 'SAR', 'ZAR']
const zones = ['UTC', ...Intl.supportedValuesOf('timeZone')]
const dateFormats = [
  ['day-first', '8 Dec 2026'], ['month-first', 'Dec 8, 2026'], ['numeric', '08/12/2026'],
] as const

type ProfileDraft = { name: string; website: string; logoPath: string | null; logo?: File }

function Editor({ org, data, refresh }: { org: string; data: StudioPreferences; refresh: () => Promise<unknown> }) {
  const cache = useQueryClient()
  const [profileDraft, setProfile] = useState<ProfileDraft>()
  const [regionalDraft, setRegional] = useState<RegionalDefaults>()
  const [logoError, setLogoError] = useState('')
  const [preview, setPreview] = useState<string>()
  const unitsId = useId()
  const savedProfile: ProfileDraft = { name: data.name, website: data.website ?? '', logoPath: data.logoPath }
  const profile = profileDraft ?? savedProfile
  const savedRegion = { ...defaultRegional, ...data.regional }
  const region = regionalDraft ?? savedRegion
  const profileDirty = Boolean(profile.logo || profile.name !== savedProfile.name || profile.website !== savedProfile.website || profile.logoPath !== savedProfile.logoPath)
  const regionDirty = Object.keys(savedRegion).some((key) => {
    const field = key as keyof RegionalDefaults
    return savedRegion[field] !== region[field]
  })
  useSettingsGuard(profileDirty || regionDirty)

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
        const suffix = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[profile.logo.type]
        if (!suffix) throw new Error('Choose a PNG, JPEG or WebP logo.')
        path = org + '/' + crypto.randomUUID() + '.' + suffix
        const { error } = await supabase.storage.from('studio-logos').upload(path, profile.logo)
        if (error) throw error
      }
      await planningRpc('save_organization_preferences', {
        p_org: org, p_section: 'profile', p_expected: data.version,
        p_value: { name: profile.name, website: profile.website, logoPath: path },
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
  })
  const saveRegion = useMutation({
    mutationFn: () => planningRpc('save_organization_preferences', {
      p_org: org, p_section: 'regional', p_expected: data.version, p_value: region,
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
  const editRegion = (values: Partial<RegionalDefaults>) => { saveRegion.reset(); setRegional({ ...region, ...values }) }

  async function chooseLogo(file?: File) {
    if (!file) return
    setLogoError('')
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 3 * 1024 * 1024) {
      setLogoError('Choose a PNG, JPEG or WebP up to 3 MB.')
      return
    }
    try {
      const bitmap = await createImageBitmap(file)
      const valid = bitmap.width === bitmap.height && bitmap.width >= 256
      bitmap.close()
      if (!valid) { setLogoError('Choose a square logo of at least 256 × 256 px.'); return }
      editProfile({ logo: file })
    } catch {
      setLogoError('This image could not be opened.')
    }
  }

  return <>
    <SettingsCard title="Studio profile" description="Choose how your studio appears in LIGN and on client invitations."
      dirty={profileDirty} busy={busy} save={data.canManage ? () => saveProfile.mutate() : undefined}
      cancel={() => { setProfile(undefined); setLogoError(''); saveProfile.reset() }}>
      <label className="studio-settings-field">Studio name
        <input className="auth-field" required maxLength={120} value={profile.name} disabled={!data.canManage || busy}
          onChange={(event) => editProfile({ name: event.target.value })} />
      </label>
      <div className="studio-logo-field">
        {logo ? <img src={logo} width={48} height={48} alt="Studio logo preview" /> : <span aria-hidden="true">{data.name.slice(0, 1).toUpperCase()}</span>}
        <div>
          <label className="studio-settings-field">Logo
            {data.canManage && <input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy}
              onChange={(event) => { void chooseLogo(event.target.files?.[0]); event.target.value = '' }} />}
          </label>
          {data.canManage && <p>Square image, at least 256 × 256 px.</p>}
          {data.canManage && logo && <button type="button" className="management-text-button" disabled={busy}
            onClick={() => { setLogoError(''); editProfile({ logo: undefined, logoPath: null }) }}>Remove logo</button>}
          {logoError && <p className="studio-settings-error" role="alert">{logoError}</p>}
        </div>
      </div>
      <label className="studio-settings-field">Website (optional)
        <input className="auth-field" type="url" maxLength={300} value={profile.website} disabled={!data.canManage || busy}
          placeholder="https://yourstudio.com" onChange={(event) => editProfile({ website: event.target.value })} />
      </label>
      {saveProfile.isError && <p className="studio-settings-error" role="alert">{settingsError(saveProfile.error)}</p>}
    </SettingsCard>
    <SettingsCard title="Regional" description="Set the currency, measurements and date defaults for new projects."
      dirty={regionDirty} busy={busy} save={data.canManage ? () => saveRegion.mutate() : undefined}
      cancel={() => { setRegional(undefined); saveRegion.reset() }}>
      <label className="studio-settings-field">Currency
        <select className="auth-field" value={region.currency} disabled={!data.canManage || busy}
          onChange={(event) => editRegion({ currency: event.target.value })}>
          {currencies.map((currency) => <option key={currency}>{currency}</option>)}
        </select>
      </label>
      <fieldset className="studio-units" disabled={!data.canManage || busy}>
        <legend>Units</legend>
        <div>{(['metric', 'imperial'] as const).map((unit) => <label key={unit}>
          <input type="radio" name={unitsId} checked={region.units === unit}
            onChange={() => editRegion({ units: unit })} />
          <span>{unit === 'metric' ? 'Metric' : 'Imperial'}</span>
        </label>)}</div>
      </fieldset>
      <label className="studio-settings-field">Time zone
        <select className="auth-field" value={region.timeZone} disabled={!data.canManage || busy}
          onChange={(event) => editRegion({ timeZone: event.target.value })}>
          {[...new Set([...zones, region.timeZone])].map((zone) => <option key={zone}>{zone}</option>)}
        </select>
      </label>
      <label className="studio-settings-field">Date format
        <select className="auth-field" value={region.dateFormat} disabled={!data.canManage || busy}
          onChange={(event) => editRegion({ dateFormat: event.target.value as RegionalDefaults['dateFormat'] })}>
          {dateFormats.map(([id, example]) => <option key={id} value={id}>{example}</option>)}
        </select>
      </label>
      {saveRegion.isError && <p className="studio-settings-error" role="alert">{settingsError(saveRegion.error)}</p>}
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
