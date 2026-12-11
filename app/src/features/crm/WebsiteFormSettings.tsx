import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router'
import { ArrowLeft, LockKeyhole } from 'lucide-react'
import { toast } from 'sonner'
import { env } from '@/env'
import { InvitePicker } from '@/features/access/InvitePicker'
import { SettingsCard, SettingsRow, useSettingsGuard } from '@/features/organization/SettingsCard'
import { useConfirm, useCopyLinkDialog } from '@/ui/dialog'
import type { WorkspaceRow } from '@/shell/queries'
import { Avatar, CrmSelect, CrmSwitch } from './controls'
import { useWebsiteForm, websiteFields, websiteFormLink, type WebsiteForm, type WebsiteSettings } from './intakeQueries'
import { crmError, crmRpc } from './queries'
import { useEnquiryAssignees } from './enquiryFormQueries'

const endpoint = env.supabaseUrl.replace(/\/$/, '') + '/functions/v1/crm-intake/webhook'
const example = JSON.stringify({
  name: 'Alex Taylor', company: 'Example Studio', email: 'alex@example.com', phone: '+1 555 0100',
  requirements: 'Refit a storefront', budget: '40,000–60,000', timeline: 'This autumn', source: 'Studio website',
}, null, 2)

export default function WebsiteFormSettings({ org, workspaces, back }: { org: string; workspaces: WorkspaceRow[]; back: string }) {
  const form = useWebsiteForm(org)
  const navigate = useNavigate()
  useEffect(() => {
    const handleBack = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.key !== 'ArrowLeft') return
      event.preventDefault()
      void navigate(back, { replace: true })
    }
    window.addEventListener('keydown', handleBack)
    return () => window.removeEventListener('keydown', handleBack)
  }, [back, navigate])

  return <div className="management-page crm-form-page">
    <Link className="crm-form-back" to={back} replace><ArrowLeft size={16} aria-hidden="true" /> Enquiries</Link>
    <nav aria-label="Breadcrumb"><Link to={back} replace>Enquiries</Link> / <span aria-current="page">Website form</span></nav>
    <header><h1>Website form</h1><p>Let people enquire from your website. Submissions arrive in Enquiries.</p></header>
    {form.isPending ? <p role="status">Loading form settings…</p>
      : form.isError ? <p role="alert">Could not load form settings. <button type="button" className="auth-link" onClick={() => void form.refetch()}>Retry</button></p>
      : form.data ? <FormCards key={form.data.anchor} form={form.data} org={org} workspaces={workspaces} refresh={form.refetch} onBack={() => void navigate(back, { replace: true })} />
      : <p>Workspace leadership can manage the website form.</p>}
  </div>
}

function FormCards({ form, org, workspaces, refresh, onBack }: {
  form: WebsiteForm; org: string; workspaces: WorkspaceRow[]; refresh: () => Promise<unknown>; onBack: () => void
}) {
  const { settings, anchor } = form
  const [draft, setDraft] = useState<string>()
  const [secret, setSecret] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const flight = useRef(false)
  const confirm = useConfirm()
  const showCopy = useCopyLinkDialog()
  const dirty = draft !== undefined && draft !== settings.thanks
  useSettingsGuard(dirty, { title: 'Discard unsaved changes?', confirmLabel: 'Discard', cancelLabel: 'Keep editing' })
  const assignment = useEnquiryAssignees(org)
  const soleAssignee = assignment.data?.assignees.find(({ id }) => id === assignment.data?.soleAssigneeId)
  const assignees = useQuery({
    queryKey: ['crm-intake-assignees', anchor, settings.destination],
    enabled: Boolean(assignment.data && !soleAssignee && settings.destination && workspaces.some((item) => item.id === settings.destination)),
    queryFn: () => crmRpc<{ id: string; name: string }[]>('crm_website_form_assignees', { p_workspace: settings.destination }),
  })

  async function copy(value: string, label: string) {
    try { await navigator.clipboard.writeText(value); toast.success(label) }
    catch { showCopy(value) }
  }
  async function change<T>(work: () => Promise<T>, afterSave: (result: T) => void = () => { toast.success('Saved') }) {
    if (flight.current) return
    flight.current = true
    setBusy(true)
    setError('')
    try {
      const result = await work()
      await refresh()
      afterSave(result)
    } catch (error) { setError(crmError(error, 'Could not save the website form settings. Try again.')) }
    finally { flight.current = false; setBusy(false) }
  }
  const patch = (value: Partial<WebsiteSettings>, done?: () => void) =>
    change(() => crmRpc('crm_save_website_form_settings', { p_workspace: anchor, p_patch: value }), () => {
      done?.()
      toast.success('Saved')
    })

  async function toggleForm(enabled: boolean) {
    if (!enabled && !await confirm({ title: 'Turn off the website form?', description: 'Your link and embed will pause until you turn the form back on.',
      confirmLabel: 'Turn off form', tone: 'danger' })) return
    await change(async () => {
      await crmRpc('crm_save_website_form_settings', { p_workspace: anchor, p_patch: {} })
      return crmRpc<{ firstPublished?: boolean }>('crm_manage_intake', { p_workspace: anchor, p_channel: 'form', p_action: enabled ? 'resume' : 'pause' })
    }, ({ firstPublished }) => {
      if (firstPublished) toast.success('Website form is live', { action: { label: 'Back to enquiries', onClick: onBack } })
      else toast.success('Saved')
    })
  }

  async function generateKey() {
    if (form.webhookEnabled && !await confirm({ title: 'Regenerate the webhook key?', description: 'The current key will stop accepting submissions.',
      confirmLabel: 'Regenerate key', tone: 'danger' })) return
    await change(async () => {
      const next = await crmRpc<{ token: string | null }>('crm_manage_intake', { p_workspace: anchor, p_channel: 'webhook', p_action: 'rotate' })
      setSecret(next.token ?? '')
    })
  }

  const url = form.token ? websiteFormLink(form.token) : ''
  const embed = `<iframe src="${url}?embed=1" title="Project enquiry"\n  width="100%" height="900" style="border:0"\n  referrerpolicy="no-referrer"></iframe>`
  const copyField = (label: string, value: string, action: ReactNode) => <div className="crm-form-inline">
    <input aria-label={label} value={value} readOnly onFocus={(event) => event.currentTarget.select()} />{action}
  </div>

  return <>
    {error && <p className="crm-error" role="alert">{error}</p>}
    <SettingsCard title="Form" description="">
      <SettingsRow label="Form status" hint={url ? '' : form.paused
        ? 'Turn it on to resume your existing link and website embed.'
        : 'Turn it on to get a link and embed code.'}>
        <CrmSwitch label={url ? 'Live' : 'Off'} accessibleLabel="Form status" checked={Boolean(url)} disabled={busy} onChange={(enabled) => void toggleForm(enabled)} />
      </SettingsRow>
      {url && <>
        <SettingsRow label="Form link" hint="Share it anywhere: email signature, Instagram bio, WhatsApp." actions>
          {copyField('Form link', url, <><button type="button" className="management-button" onClick={() => void copy(url, 'Form link copied')}>Copy</button>
            <a className="management-button" href={url} target="_blank" rel="noreferrer">Open</a></>)}
        </SettingsRow>
        <SettingsRow label="Add to your website" hint="Paste it where the form should appear (Webflow, Framer, WordPress, Squarespace).">
          <div className="crm-form-code"><pre tabIndex={0}>{embed}</pre>
            <button type="button" className="management-button" onClick={() => void copy(embed, 'Embed code copied')}>Copy code</button></div>
        </SettingsRow>
        <SettingsRow label="Preview" hint="" actions>
          <a className="management-button" href={url} target="_blank" rel="noreferrer">Preview form</a>
        </SettingsRow>
      </>}
    </SettingsCard>
    <SettingsCard title="What the form asks" description="" dirty={dirty} busy={busy} cancel={() => setDraft(undefined)}
      save={() => void patch({ thanks: (draft ?? settings.thanks).trim() }, () => setDraft(undefined))}>
      {['Name', 'Email'].map((label) => <SettingsRow key={label} label={label} hint="" actions>
        <span className="crm-form-locked"><LockKeyhole size={15} aria-hidden="true" /> Always on</span>
      </SettingsRow>)}
      {websiteFields.map(([field, label]) => <SettingsRow key={field} label={label}
        hint={field === 'projectType' ? 'Uses the disciplines enabled for your studio.' : ''} actions>
        <CrmSwitch label={settings[field] ? 'On' : 'Off'} accessibleLabel={label} checked={settings[field]} disabled={busy} onChange={(checked) => void patch({ [field]: checked })} />
      </SettingsRow>)}
      <SettingsRow label="After submitting" hint="Shown after the form is submitted.">
        <label className="crm-field">Thank-you message<input required maxLength={300} readOnly={busy} value={draft ?? settings.thanks} onChange={(event) => setDraft(event.target.value)} /></label>
      </SettingsRow>
    </SettingsCard>
    <SettingsCard title="Where enquiries go" description="">
      <SettingsRow label="Workspace" hint="">
        <CrmSelect label="Workspace" value={settings.destination ?? ''} disabled={busy} options={[
          { value: '', label: 'Decide later' }, ...workspaces.map(({ id, name }) => ({ value: id, label: name })),
          ...(settings.destination && !workspaces.some(({ id }) => id === settings.destination)
            ? [{ value: settings.destination, label: 'Current workspace', disabled: true }] : []),
        ]} onChange={(destination) => void patch({ destination: destination || null, assignee: null })} />
      </SettingsRow>
      <SettingsRow label="Assign to" hint={soleAssignee ? 'New enquiries are assigned to you automatically.'
        : settings.destination ? '' : 'Choose a workspace to assign a team member.'}>
        {soleAssignee ? <span className="crm-assignee"><Avatar name={soleAssignee.name} />{soleAssignee.name}</span>
          : assignment.isPending ? <span role="status">Loading team members…</span>
            : assignment.isError ? <p role="alert">Could not load team members. <button type="button" className="auth-link" onClick={() => void assignment.refetch()}>Retry</button></p>
              : <InvitePicker label="Assign to" hideLabel searchLabel="Search team members" value={settings.assignee ?? ''}
          disabled={busy || !settings.destination || !assignees.data}
          choices={[{ id: '', name: 'Unassigned' }, ...(assignees.data ?? []).map((member) => ({
            id: member.id, name: member.name, icon: <Avatar name={member.name} />,
          }))]} onChange={(assignee) => void patch({ assignee: assignee || null })} />}
        {assignees.isError && <p role="alert">Could not load team members. <button type="button" className="auth-link" onClick={() => void assignees.refetch()}>Retry</button></p>}
      </SettingsRow>
      <SettingsRow label="Notify" hint="">
        <fieldset className="crm-form-checks" aria-label="Email notifications" disabled={busy}>
          <label><input type="checkbox" checked={settings.emailAssignee} onChange={(event) => void patch({ emailAssignee: event.target.checked })} /> Email the assignee</label>
          <label><input type="checkbox" checked={settings.emailLeadership} onChange={(event) => void patch({ emailLeadership: event.target.checked })} /> Email owners and admins</label>
        </fieldset>
      </SettingsRow>
    </SettingsCard>
    <details className="studio-settings-card crm-form-advanced">
      <summary>For developers: connect an existing form</summary>
      <div>
        <p>Already have a form (Typeform, Tally, your own site)? Send submissions to LIGN with a webhook.</p>
        {!form.webhookEnabled && <button type="button" className="management-button" disabled={busy} onClick={() => void generateKey()}>Generate webhook key</button>}
        {form.webhookEnabled && <>
          <div className="crm-field"><span>Endpoint URL</span>
            {copyField('Endpoint URL', endpoint, <button type="button" className="management-button" onClick={() => void copy(endpoint, 'Endpoint copied')}>Copy</button>)}
          </div>
          <div className="crm-field"><span>Secret key</span>
            {copyField('Secret key', secret || '••••••••••••••••', <>
              {secret && <button type="button" className="management-button" onClick={() => void copy(secret, 'Secret key copied')}>Copy</button>}
              <button type="button" className="management-button" disabled={busy} onClick={() => void generateKey()}>Regenerate</button>
            </>)}
          </div>
          <div className="crm-form-code"><strong>Example payload</strong>
            <p>POST JSON with <code>Authorization: Bearer YOUR_KEY</code> and an <code>Idempotency-Key</code> header. Reuse the same submission ID for retries.</p>
            <pre tabIndex={0}>{example}</pre>
            <button type="button" className="management-button" onClick={() => void copy(example, 'Payload copied')}>Copy payload</button>
          </div>
          <p className="crm-form-warning">Keep the key on your server. Don’t put it in website code.</p>
        </>}
      </div>
    </details>
  </>
}
