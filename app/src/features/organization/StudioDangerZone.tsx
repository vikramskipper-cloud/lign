import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import { planningRpc } from '@/features/planning/queries'
import { Button } from '@/features/planning/PlanningButton'
import { Modal, useConfirm } from '@/ui/dialog'
import { SettingsCard, SettingsRow, settingsError } from './SettingsCard'

export function StudioDangerZone({ org, name, requested, onChange }: {
  org: string
  name: string
  requested: boolean
  onChange: () => Promise<unknown>
}) {
  const { user } = useSession()
  const cache = useQueryClient()
  const confirm = useConfirm()
  const [action, setAction] = useState<'transfer' | 'delete'>()
  const [value, setValue] = useState('')
  const members = useQuery({
    queryKey: ['studio-transfer-candidates', org],
    enabled: action === 'transfer',
    queryFn: async () => {
      const { data, error } = await supabase.from('organization_members')
        .select('user_id, profile:profiles!organization_members_user_id_fkey(display_name)')
        .eq('organization_id', org).eq('status', 'active')
      if (error) throw error
      const rows = data as unknown as { user_id: string; profile: { display_name: string } | null }[]
      return rows.filter((member) => member.user_id !== user?.id && member.profile)
        .map((member) => ({ id: member.user_id, name: member.profile!.display_name }))
        .sort((first, second) => first.name.localeCompare(second.name))
    },
  })
  const mutation = useMutation({
    mutationFn: () => action === 'transfer'
      ? planningRpc('transfer_studio_ownership', { p_org: org, p_member: value })
      : planningRpc('request_organization_deletion', { p_org: org, p_typed_name: value }),
    onSuccess: async () => {
      await Promise.all([
        onChange(),
        cache.invalidateQueries({ queryKey: ['organizations'] }),
        cache.invalidateQueries({ queryKey: ['organization-design-profile'] }),
        cache.invalidateQueries({ queryKey: ['people-directory'] }),
        cache.invalidateQueries({ queryKey: ['access-directory'] }),
      ])
      toast.success(action === 'transfer' ? 'Ownership transferred' : 'Deletion requested')
      setAction(undefined)
    },
  })
  const open = (next: typeof action) => { setValue(''); mutation.reset(); setAction(next) }
  const transfer = action === 'transfer'
  const selected = members.data?.find((member) => member.id === value)
  const submit = async () => {
    if (transfer && (!selected || !(await confirm({
      title: 'Transfer ownership?', description: `${selected.name} will become an owner and you will become an admin.`,
      confirmLabel: 'Transfer ownership', tone: 'danger',
    })))) return
    mutation.mutate()
  }

  return <SettingsCard title="Danger zone" description="Manage the ownership or removal of this organisation." danger>
    <SettingsRow label="Transfer ownership" hint="Make another member the owner. You’ll become an admin." actions>
      <Button variant="secondary" onClick={() => open('transfer')}>Transfer…</Button>
    </SettingsRow>
    <SettingsRow label="Delete organisation" hint={`Request permanent deletion of ${name}, its workspaces and projects.`} actions>
      {requested ? <p role="status">Organisation deletion requested.</p> :
        <button type="button" className="studio-delete-button" onClick={() => open('delete')}>Delete organisation…</button>}
    </SettingsRow>
    {action && <Modal title={transfer ? 'Transfer ownership' : 'Delete organisation?'} className="lign-warm"
      subtitle={transfer ? 'Choose an active studio member.' : 'Request removal by LIGN. The organisation remains available while the request is reviewed.'}
      onClose={() => { if (!mutation.isPending) open(undefined) }}
      footer={<>
        <Button variant="secondary" disabled={mutation.isPending} onClick={() => open(undefined)}>Cancel</Button>
        <Button style={transfer ? undefined : { background: '#B42318', borderColor: '#B42318' }}
          disabled={mutation.isPending || (transfer ? !selected : value !== name)} onClick={() => void submit()}>
          {transfer ? 'Continue' : 'Request deletion'}
        </Button>
      </>}>
      {transfer ? <label className="studio-settings-field">New owner
        <select className="auth-field" value={value} disabled={mutation.isPending || members.isPending} onChange={(event) => setValue(event.target.value)}>
          <option value="">{members.isPending ? 'Loading members…' : 'Select a member'}</option>
          {members.data?.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
        </select>
      </label> : <label className="studio-settings-field">Type {name}
        <input className="auth-field" value={value} disabled={mutation.isPending} onChange={(event) => setValue(event.target.value)} />
      </label>}
      {members.isError && transfer && <p role="alert">Could not load studio members.</p>}
      {mutation.isError && <p className="studio-settings-error" role="alert">{settingsError(mutation.error)}</p>}
    </Modal>}
  </SettingsCard>
}
