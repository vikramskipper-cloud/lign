import { useDeferredValue, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { DialogClose, Modal, useConfirm } from '@/ui/dialog'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/ui/dropdown-menu'
import { InvitePicker } from '@/features/access/InvitePicker'
import { useClientRelationships } from './clientRelationshipsQuery'
import { MoreActions } from './controls'
import { crmError, crmRpc, emptyCrmFilters, useCrmList, type Client } from './queries'

const countLabel = (count: number, noun: string, plural = noun + 's') => count + ' ' + (count === 1 ? noun : plural)

export function ClientActions({ client, admin, projectCount, edit, removed, open, newEnquiry, giveAccess }: {
  client: Client; admin: boolean; projectCount?: number; edit: () => void; removed: (replacement?: string) => void
  open?: () => void; newEnquiry?: () => void; giveAccess?: () => void
}) {
  const cache = useQueryClient()
  const confirm = useConfirm()
  const [merge, setMerge] = useState(false)
  const [targetSearch, setTargetSearch] = useState('')
  const [target, setTarget] = useState<{ id: string; name: string }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const clients = useCrmList(client.organization_id, 'clients', { ...emptyCrmFilters, search: useDeferredValue(targetSearch.trim()), enabled: merge })
  const options = (clients.data?.rows ?? []).filter((item) => item.id !== client.id)
    .map((item) => ({ id: item.id, name: item.name }))
  if (target && !options.some((option) => option.id === target.id)) options.unshift(target)
  const source = useClientRelationships(client, merge)
  const destination = useClientRelationships({ id: target?.id ?? '', organization_id: client.organization_id }, merge)
  const targetContacts = destination.data?.contacts
  const preview = source.data && targetContacts && {
    contacts: source.data.contacts.filter((entry) => !targetContacts.some(({ id }) => id === entry.id)).length,
    projects: source.data.projects.length,
    enquiries: source.data.enquiries.length,
  }
  const hasProjects = Boolean(projectCount)

  async function manage(action: 'merge' | 'delete') {
    if (busy) return
    if (action === 'merge' && (!target || !preview)) return
    if (action === 'delete' && (projectCount === undefined || hasProjects || !await confirm({
      title: 'Delete ' + client.name + '?',
      description: 'This permanently removes the client record.',
      confirmLabel: 'Delete client', tone: 'danger',
    }))) return
    setBusy(true)
    setError('')
    try {
      await crmRpc('crm_manage_record', { p_org: client.organization_id, p_kind: 'client', p_id: client.id, p_action: action, p_target: action === 'merge' ? target?.id : null })
      setMerge(false)
      void cache.invalidateQueries({ queryKey: ['crm'] })
      removed(action === 'merge' ? target?.id : undefined)
      toast.success(action === 'merge' ? 'Merged into ' + target?.name : 'Client deleted')
    } catch (failure) {
      const message = crmError(failure, 'Could not update this client.')
      if (action === 'merge') setError(message)
      else toast.error(message)
    } finally { setBusy(false) }
  }

  return <>
    <MoreActions label={'Actions for ' + client.name} menuClassName="crm-client-row-menu">
      {open && <DropdownMenuItem onSelect={open}>Open client</DropdownMenuItem>}
      {newEnquiry && <DropdownMenuItem onSelect={newEnquiry}>New enquiry for this client</DropdownMenuItem>}
      {giveAccess && <DropdownMenuItem disabled={!hasProjects} onSelect={giveAccess}>Give project access</DropdownMenuItem>}
      <DropdownMenuItem onSelect={edit}>Edit details</DropdownMenuItem>
      {admin && <>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={busy || projectCount === undefined} onSelect={() => {
          setTarget(undefined); setTargetSearch(''); setError(''); setMerge(true)
        }}>{open ? 'Merge into another client…' : 'Merge into…'}</DropdownMenuItem>
        <DropdownMenuItem disabled={busy || projectCount === undefined || hasProjects} className="crm-client-delete"
          onSelect={() => void manage('delete')}>
          <span>Delete client…</span>
          {hasProjects && <small>Move or unlink its projects first</small>}
        </DropdownMenuItem>
      </>}
    </MoreActions>
    {merge && <Modal size="sm" title="Merge into another client" subtitle={client.name} onClose={() => setMerge(false)} dismissDisabled={busy}
      footer={<><DialogClose type="button" disabled={busy}>Cancel</DialogClose>
        <button type="button" data-modal-primary disabled={!target || !preview || busy} onClick={() => void manage('merge')}>{busy ? 'Merging…' : 'Merge'}</button>
      </>}>
      <InvitePicker label="Client to keep" value={target?.id ?? ''} choices={options} onChange={(id) => setTarget(options.find((option) => option.id === id))}
        onSearchChange={setTargetSearch} disabled={busy} />
      {target && (preview
        ? <p role="status">{countLabel(preview.contacts, 'contact')}, {countLabel(preview.projects, 'project')} and {countLabel(preview.enquiries, 'enquiry', 'enquiries')} will move to {target.name}.</p>
        : source.isError || destination.isError || (source.isSuccess && !source.data) || (destination.isSuccess && !destination.data)
          ? <p role="alert">Could not load the merge preview. <button type="button" className="auth-link" onClick={() => {
            void source.refetch(); void destination.refetch()
          }}>Retry</button></p>
          : <p role="status">Loading merge preview…</p>)}
      {error && <p className="crm-error" role="alert">{error}</p>}
    </Modal>}
  </>
}
