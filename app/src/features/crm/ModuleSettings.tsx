import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { SettingsCard, SettingsRow, useSettingsGuard } from '@/features/organization/SettingsCard'
import { crmError, crmRpc } from './queries'
import { useCrmModule, type CrmModule } from './module'

export function useSaveCrmModule(org: string) {
  const cache = useQueryClient()
  return useMutation({
    mutationFn: ({ enabled, access }: Pick<CrmModule, 'enabled' | 'access'>) =>
      crmRpc('crm_set_module', { p_org: org, p_enabled: enabled, p_access: access }),
    onSuccess: async () => {
      await Promise.all(['crm-module', 'crm', 'notification'].map((key) => cache.invalidateQueries({ queryKey: [key] })))
      toast.success('Saved')
    },
  })
}

export default function ModuleSettings({ org }: { org: string }) {
  const query = useCrmModule(org)
  const [draft, setDraft] = useState<Pick<CrmModule, 'enabled' | 'access'>>()
  const value = draft ?? query.data
  const dirty = Boolean(draft && (draft.enabled !== query.data?.enabled || draft.access !== query.data?.access))
  const save = useSaveCrmModule(org)
  useSettingsGuard(dirty)
  if (query.isPending) return <p role="status">Loading modules…</p>
  if (!value || query.isError) return <p role="alert">Could not load modules. <button onClick={() => void query.refetch()}>Retry</button></p>
  if (!query.data?.canManage) return <p>Studio owners and admins manage modules.</p>
  return <SettingsCard title="CRM" description="Manage access to enquiries and client records." busy={save.isPending} dirty={dirty}
    cancel={() => { setDraft(undefined); save.reset() }} save={() => {
      if (draft) save.mutate(draft, { onSuccess: () => setDraft(undefined) })
    }}>
    <SettingsRow label="Enable CRM" hint="Turning CRM off pauses enquiry intake and retains your records." htmlFor="crm-enabled">
      <input id="crm-enabled" type="checkbox" role="switch" checked={value.enabled} disabled={save.isPending}
        onChange={(event) => setDraft({ access: value.access, enabled: event.target.checked })} />
    </SettingsRow>
    <SettingsRow label="Who can use CRM" hint="Choose which studio members can view and edit CRM records." htmlFor="crm-access">
      <select id="crm-access" className="auth-field" value={value.access} disabled={save.isPending}
        onChange={(event) => setDraft({ enabled: value.enabled, access: event.target.value as CrmModule['access'] })}>
        <option value="owners_admins">Owners and admins</option><option value="all_members">All studio members</option>
      </select>
    </SettingsRow>
    {save.isError && <p role="alert">{crmError(save.error, 'Could not save module settings.')}</p>}
  </SettingsCard>
}
