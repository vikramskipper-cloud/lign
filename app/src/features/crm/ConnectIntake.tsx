import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft } from 'lucide-react'
import { useSession } from '@/auth/SessionProvider'
import { env } from '@/env'
import { DialogClose, Modal, useConfirm, useCopyLinkDialog } from '@/ui/dialog'
import { toast } from 'sonner'
import { CrmSelect } from './controls'
import { crmError, crmRpc } from './queries'
import type { WorkspaceRow } from '@/shell/queries'
import { intakeStatusQuery, type IntakeChannel, type IntakeStatus } from './intakeQueries'

const endpoint = env.supabaseUrl.replace(/\/$/, '') + '/functions/v1/crm-intake/webhook'

export default function ConnectIntake({ options, selectedWorkspace, close }: {
  options: WorkspaceRow[]; selectedWorkspace: string; close: () => void
}) {
  const initial = options.find((item) => item.id === selectedWorkspace)?.id ?? options[0]?.id ?? ''
  const [workspace, setWorkspace] = useState(initial)
  return <Modal title="Connect enquiry form" subtitle="New submissions go to this workspace." size="lg"
    className="lign-warm crm-modal" onClose={close} dirty={false}
    footer={<DialogClose type="button" data-modal-cancel>
      <ArrowLeft size={16} aria-hidden="true" /> Back to enquiries
    </DialogClose>}>
    <div className="crm-field"><span>Workspace</span><CrmSelect label="Workspace" value={workspace} onChange={setWorkspace}
      options={options.map((item) => ({ value: item.id, label: item.name }))} /></div>
    {workspace && <IntakeSettings key={workspace} workspace={workspace} />}
  </Modal>
}

function IntakeSettings({ workspace }: { workspace: string }) {
  const { user } = useSession()
  const cache = useQueryClient()
  const showCopy = useCopyLinkDialog()
  const confirm = useConfirm()
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); toast.success('Copied.') }
    catch { showCopy(value) }
  }
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const formQuery = useQuery(intakeStatusQuery(user?.id, workspace, 'form'))
  const webhookQuery = useQuery(intakeStatusQuery(user?.id, workspace, 'webhook'))
  const form = formQuery.data
  const webhook = webhookQuery.data
  async function testWebhook() {
    setBusy(true)
    setError('')
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ name: 'Test enquiry', email: 'test@example.com', requirements: 'Test website connection', source: 'Webhook test' }),
      })
      if (!response.ok) throw new Error('Webhook request failed')
      await cache.invalidateQueries({ queryKey: ['crm'] })
      toast.success('Test enquiry received.')
    } catch { setError('Could not send the test enquiry. Check the webhook connection and try again.') }
    finally { setBusy(false) }
  }
  async function change(channel: IntakeChannel, action: 'rotate' | 'revoke') {
    const active = (channel === 'form' ? form : webhook)?.enabled
    if (active) {
      const label = channel === 'form' ? 'form' : 'webhook'
      const accepted = await confirm({
        title: action === 'revoke' ? 'Disable this ' + label + '?' : 'Rotate the webhook key?',
        description: 'The existing ' + (channel === 'form' ? 'link and embed' : 'key') + ' will stop accepting submissions.',
        confirmLabel: action === 'revoke' ? 'Disable ' + label : 'Rotate key',
        tone: 'danger',
      })
      if (!accepted) return
    }
    setBusy(true)
    setError('')
    try {
      const result = await crmRpc<IntakeStatus>('crm_manage_intake', { p_workspace: workspace, p_channel: channel, p_action: action })
      if (channel === 'webhook') setKey(result.token ?? '')
      await cache.invalidateQueries({ queryKey: intakeStatusQuery(user?.id, workspace, channel).queryKey })
    } catch (error) { setError(crmError(error, 'Could not update this connection.')) }
    finally { setBusy(false) }
  }
  const url = form?.token ? window.location.origin + '/enquire/' + form.token : ''
  const embed = url ? '<iframe src="' + url + '?embed=1" title="Project enquiry" width="100%" height="740" style="border:0" referrerpolicy="no-referrer"></iframe>' : ''
  return <>
    {error && <p className="crm-error" role="alert">{error}</p>}
    {(formQuery.isError || webhookQuery.isError) && <p role="alert">Could not load connection settings. <button type="button" className="auth-link"
      onClick={() => { void formQuery.refetch(); void webhookQuery.refetch() }}>Retry</button></p>}
    <section className="crm-connect-section">
      <h3>Hosted form and embed</h3>
      <p>Let prospects enquire from your website without a LIGN account.</p>
      <div className="crm-connect-actions">
        {url ? <>
          <button type="button" className="management-button" onClick={() => void copy(url)}>Copy link</button>
          <button type="button" className="management-button" onClick={() => void copy(embed)}>Copy embed code</button>
          <button type="button" className="management-button" disabled={busy} onClick={() => void change('form', 'revoke')}>Disable form</button>
        </> : <button type="button" className="management-button" disabled={busy || !form} onClick={() => void change('form', 'rotate')}>Enable form</button>}
      </div>
    </section>
    <section className="crm-connect-section">
      <h3>Existing forms and tools</h3>
      <p>POST JSON to the webhook from your form’s backend or automation tool. Keep the key on the server.</p>
      <div className="crm-connect-actions">
        <button type="button" className="management-button" disabled={busy || !webhook} onClick={() => void change('webhook', 'rotate')}>{webhook?.enabled ? 'Rotate webhook key' : 'Generate webhook key'}</button>
        {webhook?.enabled && <>
          <button type="button" className="management-button" onClick={() => void copy(endpoint)}>Copy webhook URL</button>
          <button type="button" className="management-button" disabled={busy} onClick={() => void change('webhook', 'revoke')}>Disable webhook</button>
        </>}
      </div>
      {key && <>
        <label className="crm-field">Webhook key (shown once)<input readOnly value={key} onFocus={(event) => event.target.select()} /></label>
        <button type="button" className="management-button" disabled={busy} onClick={() => void testWebhook()}>Send test enquiry</button>
      </>}
      {webhook?.enabled && <>
        <p>Use the same Idempotency-Key when retrying a submission. To verify your connection, send this sample. It will create a real enquiry.</p>
        <pre>{'POST ' + endpoint + '\nAuthorization: Bearer YOUR_KEY\nContent-Type: application/json\nIdempotency-Key: website-test-001\n\n{"name":"Test enquiry","email":"test@example.com",\n "requirements":"Test website connection","source":"Studio website"}'}</pre>
      </>}
    </section>
  </>
}
