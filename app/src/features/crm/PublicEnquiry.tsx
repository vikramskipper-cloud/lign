import { useRef, useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import { env } from '@/env'
import { EnquiryFields } from './EnquiryFields'
import '@/features/organization/navigation.css'
import './crm.css'

export function Component() {
  const { intake_token: token } = useParams()
  const valid = Boolean(token && /^[a-f0-9]{64}$/.test(token))
  const [submissionId] = useState(() => crypto.randomUUID())
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const flight = useRef(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!valid || flight.current) return
    const data = Object.fromEntries(new FormData(event.currentTarget))
    if (!String(data.requirements ?? '').trim() || (!String(data.email ?? '').trim() && !String(data.phone ?? '').trim())) {
      setMessage('Describe your project and enter an email address or phone number.')
      return
    }
    flight.current = true
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch(env.supabaseUrl.replace(/\/$/, '') + '/functions/v1/crm-intake', {
        method: 'POST', headers: { 'Content-Type': 'application/json', apikey: env.supabaseAnonKey },
        body: JSON.stringify({ ...data, token, submissionId }),
      })
      const result = await response.json()
      if (!response.ok || !result.received) {
        setMessage(result.message ?? 'Could not submit your enquiry. Try again.')
        return
      }
      setSent(true)
    } catch { setMessage('Could not submit your enquiry. Try again.') }
    finally { flight.current = false; setBusy(false) }
  }

  return <main className="lign-warm crm-public">
    <div className="management-card crm-public-panel">
      <h1>{sent ? 'Enquiry received' : 'Project enquiry'}</h1>
      {sent ? <p role="status">Thank you. The studio can now review your enquiry.</p> : !valid
        ? <p role="alert">This enquiry link is unavailable.</p>
        : <>
          <p>Tell the studio what you’re planning and how to reach you.</p>
          <form className="crm-fields" onSubmit={submit}>
            <EnquiryFields disabled={busy} />
            <div hidden><label>Website<input type="text" name="website" tabIndex={-1} autoComplete="off" /></label></div>
            {message && <p className="crm-error" role="alert">{message}</p>}
            <button type="submit" className="management-button management-primary" disabled={busy}>{busy ? 'Sending…' : 'Send enquiry'}</button>
          </form>
        </>}
    </div>
  </main>
}
