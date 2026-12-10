import { useRef, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router'
import { env } from '@/env'
import { studioLogo } from '@/features/organization/preferences'
import { PhoneField } from '@/ui/PhoneField'
import { Field } from './EnquiryFields'
import { CrmSelect } from './controls'
import { crmRpc } from './queries'
import type { LiveWebsiteForm, PublicWebsiteForm } from './intakeQueries'
import '@/features/organization/navigation.css'
import './crm.css'

export function Component() {
  const { intake_token: token } = useParams()
  const valid = Boolean(token && /^[a-f0-9]{64}$/.test(token))
  const form = useQuery({
    enabled: valid,
    queryKey: ['public-enquiry-form', token],
    queryFn: () => crmRpc<PublicWebsiteForm | null>('crm_public_website_form_state', { p_token: token }),
    retry: false,
  })
  return <main className="lign-warm crm-public">
    <div className="management-card crm-public-panel">
      {!valid || form.isSuccess && !form.data ? <><h1>Project enquiry</h1><p role="alert">This enquiry link is unavailable.</p></>
        : form.isError ? <><h1>Project enquiry</h1><p role="alert">Could not load the form. <button type="button" className="auth-link" onClick={() => void form.refetch()}>Retry</button></p></>
        : form.data?.status === 'paused' ? <PausedForm form={form.data} />
        : form.data && token ? <EnquiryForm key={token} form={form.data} token={token} onUnavailable={() => void form.refetch()} />
        : <p role="status">Loading enquiry form…</p>}
    </div>
  </main>
}

function PausedForm({ form }: { form: Extract<PublicWebsiteForm, { status: 'paused' }> }) {
  const logo = studioLogo(form.logoPath)
  const website = /^https?:\/\/[^\s/]+/i.test(form.website ?? '') ? form.website : null
  return <>
    <div className="crm-public-brand">
      {logo && <img src={logo} alt="" width={40} height={40} />}
      <span>{form.studioName}</span>
    </div>
    <h1>This form is paused</h1>
    <p>Please contact {form.studioName} directly.</p>
    {website && <a className="auth-link" href={website} target="_blank" rel="noreferrer">Visit the studio website</a>}
  </>
}

function EnquiryForm({ form, token, onUnavailable }: { form: LiveWebsiteForm; token: string; onUnavailable: () => void }) {
  const [submissionId] = useState(() => crypto.randomUUID())
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [projectType, setProjectType] = useState('')
  const flight = useRef(false)
  const fields = form.fields

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (flight.current) return
    const data = Object.fromEntries(new FormData(event.currentTarget))
    flight.current = true
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch(env.supabaseUrl.replace(/\/$/, '') + '/functions/v1/crm-intake', {
        method: 'POST', headers: { 'Content-Type': 'application/json', apikey: env.supabaseAnonKey },
        body: JSON.stringify({ ...data, token, submissionId }),
      })
      const result = await response.json()
      if (response.ok && result.received) setSent(true)
      else if (response.status === 403) {
        setMessage(result.message ?? 'Could not submit your enquiry. Try again.')
        onUnavailable()
      } else setMessage(result.message ?? 'Could not submit your enquiry. Try again.')
    } catch { setMessage('Could not submit your enquiry. Try again.') }
    finally { flight.current = false; setBusy(false) }
  }

  const logo = studioLogo(form.logoPath)
  return <>
    {form.studioName && <div className="crm-public-brand">
      {logo && <img src={logo} alt="" width={40} height={40} />}
      <span>{form.studioName}</span>
    </div>}
    <h1>{sent ? 'Enquiry received' : 'Project enquiry'}</h1>
    {sent ? <p role="status">{form.thanks}</p> : <>
      <p>Tell the studio what you’re planning and how to reach you.</p>
      <form className="crm-fields" onSubmit={submit}>
        <Field label="Name"><input name="name" autoComplete="name" required maxLength={120} disabled={busy} /></Field>
        <Field label="Email"><input name="email" type="email" autoComplete="email" required maxLength={254} disabled={busy} /></Field>
        {fields.phone && <PhoneField label="Phone" fieldClassName="crm-field" name="phone" disabled={busy} />}
        {fields.company && <Field label="Company"><input name="company" autoComplete="organization" maxLength={160} disabled={busy} /></Field>}
        {fields.projectType && Object.keys(form.disciplines).length > 0 && <div className="crm-field"><span>Project type</span>
          <CrmSelect label="Project type" name="projectType" value={projectType} onChange={setProjectType} disabled={busy} options={[
            { value: '', label: 'Select a project type' },
            ...Object.entries(form.disciplines).sort(([, a], [, b]) => a.localeCompare(b)).map(([value, label]) => ({ value, label })),
          ]} /></div>}
        {fields.location && <Field label="Project location"><input name="location" maxLength={160} placeholder="e.g. Indiranagar, Bengaluru" disabled={busy} /></Field>}
        {fields.budget && <Field label="Budget range"><input name="budget" maxLength={120} disabled={busy} /></Field>}
        {fields.timeline && <Field label="Timeline"><input name="timeline" maxLength={200} disabled={busy} /></Field>}
        {fields.message && <Field label="Message"><textarea name="requirements" rows={4} maxLength={5000} disabled={busy} /></Field>}
        <div hidden><label>Website<input type="text" name="website" tabIndex={-1} autoComplete="off" /></label></div>
        {message && <p className="crm-error" role="alert">{message}</p>}
        <button type="submit" className="management-button management-primary" disabled={busy}>{busy ? 'Sending…' : 'Send enquiry'}</button>
      </form>
    </>}
  </>
}
