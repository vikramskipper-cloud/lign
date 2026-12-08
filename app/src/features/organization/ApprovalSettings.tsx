import { useId, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import { planningRpc } from '@/features/planning/queries'
import { useStudioPreferences } from './preferences'
import { SettingsCard, SettingsRow, settingsError, useSettingsGuard } from './SettingsCard'

const initialPolicy = { internalReview: true, partialBrief: true, clientSenders: 'leads', reminderDays: 0 }
type Policy = typeof initialPolicy

function Editor({ org, version, canManage, policy, refresh }: {
  org: string; version: number; canManage: boolean; policy: Partial<Policy>; refresh: () => Promise<unknown>
}) {
  const group = useId()
  const [draft, setDraft] = useState<Policy>()
  const saved = { ...initialPolicy, ...policy }
  const value = draft ?? saved
  const dirty = (Object.keys(saved) as (keyof Policy)[]).some((key) => saved[key] !== value[key])
  useSettingsGuard(dirty)
  const save = useMutation({
    mutationFn: () => planningRpc('save_organization_preferences', {
      p_org: org, p_section: 'approvals', p_expected: version, p_value: value,
    }),
    onSuccess: async () => { await refresh(); setDraft(undefined); toast.success('Saved') },
  })
  const disabled = !canManage || save.isPending
  const edit = (patch: Partial<Policy>) => { save.reset(); setDraft({ ...value, ...patch }) }
  return <SettingsCard title="Approval workflow" description="Set the rules for sharing designs and agreeing briefs across this studio."
    dirty={dirty} busy={save.isPending} save={canManage ? () => save.mutate() : undefined}
    cancel={() => { setDraft(undefined); save.reset() }}>
    <SettingsRow htmlFor={group + '-review'} label="Internal review before client" hint="Require project leadership approval before sharing a design.">
      <input id={group + '-review'} type="checkbox" role="switch" checked={value.internalReview} disabled={disabled}
        onChange={(event) => edit({ internalReview: event.target.checked })} />
    </SettingsRow>
    <SettingsRow label="Who can send work to clients" hint="Applies to design sharing and client design sign-off requests.">
      <fieldset className="studio-radio-group" disabled={disabled} aria-label="Who can send work to clients">
      <label><input name={group} type="radio" checked={value.clientSenders === 'leads'}
        onChange={() => edit({ clientSenders: 'leads' })} /> Project leads</label>
      <label><input name={group} type="radio" checked={value.clientSenders === 'contributors'}
        onChange={() => edit({ clientSenders: 'contributors' })} /> Leads and contributors</label>
      </fieldset>
    </SettingsRow>
    <SettingsRow htmlFor={group + '-partial'} label="Partial brief approval" hint="Let clients agree part of the brief so work can proceed on that scope.">
      <input id={group + '-partial'} type="checkbox" role="switch" checked={value.partialBrief} disabled={disabled}
        onChange={(event) => edit({ partialBrief: event.target.checked })} />
    </SettingsRow>
    <SettingsRow htmlFor={group + '-reminders'} label="Approval reminders" hint="Send one in-app reminder to each client with a pending design approval.">
      <select id={group + '-reminders'} className="auth-field" value={value.reminderDays} disabled={disabled}
        onChange={(event) => edit({ reminderDays: Number(event.target.value) })}>
        <option value={0}>Off</option><option value={3}>After 3 days</option><option value={7}>After 7 days</option>
      </select>
    </SettingsRow>
    {save.isError && <p role="alert" className="studio-settings-error">{settingsError(save.error)}</p>}
  </SettingsCard>
}

export default function ApprovalSettings({ org }: { org: string }) {
  const query = useStudioPreferences(org)
  if (query.isPending) return <p role="status">Loading approval settings…</p>
  if (!query.data) return <p role="alert">Approval settings unavailable. <button onClick={() => void query.refetch()}>Retry</button></p>
  return <Editor key={org} org={org} version={query.data.version} canManage={query.data.canManage}
    policy={query.data.approvals} refresh={query.refetch} />
}
