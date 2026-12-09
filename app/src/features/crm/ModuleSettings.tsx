import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { SettingsRow } from '@/features/organization/SettingsCard'
import { useConfirm } from '@/ui/dialog'
import { Segments } from './controls'
import { crmError, crmRpc } from './queries'
import { useCrmModule, type CrmModule } from './module'
import './crm.css'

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
  const save = useSaveCrmModule(org)
  const confirm = useConfirm()
  const value = query.data
  if (query.isPending) return <p role="status">Loading modules…</p>
  if (!value || query.isError) return <p role="alert">Could not load modules. <button type="button" onClick={() => void query.refetch()}>Retry</button></p>
  if (!value.canManage) return <p>Studio owners and admins manage modules.</p>
  return <section className="studio-settings-card crm-module" aria-label="CRM module">
    <SettingsRow label="CRM" hint="Enquiries and client records." htmlFor="crm-enabled" actions>
      <button type="button" id="crm-enabled" className="crm-switch" role="switch" aria-checked={value.enabled} aria-label="CRM"
        disabled={save.isPending} onClick={async () => {
          if (value.enabled && !await confirm({
            title: 'Turn off CRM?', description: 'Enquiries and clients are hidden but not deleted. You can turn it back on anytime.',
            confirmLabel: 'Turn off', tone: 'default',
          })) return
          save.mutate({ enabled: !value.enabled, access: value.access })
        }}><span /></button>
    </SettingsRow>
    {value.enabled && <SettingsRow label="Who can see CRM" hint="Choose who can view and edit CRM records.">
      <fieldset disabled={save.isPending}><legend className="sr-only">Who can see CRM</legend>
        <Segments label="Who can see CRM" value={value.access} options={[{ value: 'owners_admins', label: 'Owners & admins' }, { value: 'all_members', label: 'Everyone' }]}
          select={(access) => save.mutate({ enabled: true, access })} />
      </fieldset>
    </SettingsRow>}
    {save.isError && <p className="crm-detail-body crm-error" role="alert">{crmError(save.error, 'Could not save module settings.')}</p>}
  </section>
}
