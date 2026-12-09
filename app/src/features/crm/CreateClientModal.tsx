import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Building2, UserRound } from 'lucide-react'
import { toast } from 'sonner'
import { useSession } from '@/auth/SessionProvider'
import { EMAIL_RE } from '@/features/projects/newProject'
import { supabase } from '@/lib/supabase'
import { DialogClose, Modal } from '@/ui/dialog'
import { Avatar } from './controls'
import { crmError, crmRpc, type Client, type ClientKind, type Enquiry } from './queries'

type Origin =
  | { kind: 'directory'; workspace: string }
  | { kind: 'enquiry'; enquiry: Enquiry }
  | { kind: 'access'; client: Client }

type Duplicate = {
  kind: 'name' | 'email'
  clientId: string | null
  clientName: string | null
  clientKind: ClientKind | null
  contactId?: string
  contactName?: string
  email?: string
  contactCount?: number
}
type Lookup = { name: string; email: string }
type Fields = { kind: ClientKind; name: string; contactName: string; email: string; phone: string }

function startingFields(origin: Origin): Fields {
  if (origin.kind === 'enquiry') {
    const item = origin.enquiry
    return { kind: 'company', name: item.company || '', contactName: item.name,
      email: item.email || '', phone: item.phone || '' }
  }
  return { kind: 'company', name: '', contactName: '', email: '', phone: '' }
}

export function CreateClientModal({ org, origin, onClose, onClient, onContact }: {
  org: string; origin: Origin; onClose: () => void
  onClient?: (id: string) => void; onContact?: (email: string) => void
}) {
  const formId = useId()
  const nameRef = useRef<HTMLInputElement>(null)
  const busyRef = useRef(false)
  const cache = useQueryClient()
  const { user } = useSession()
  const [initial] = useState(() => startingFields(origin))
  const [fields, setFields] = useState(initial)
  const [lookup, setLookup] = useState<Lookup>({ name: '', email: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [emailError, setEmailError] = useState('')
  const contactClient = origin.kind === 'access' ? origin.client.id : null
  const contactMode = origin.kind === 'access'
  const company = !contactMode && fields.kind === 'company'
  const name = fields.name.trim()
  const email = fields.email.trim().toLowerCase()
  const lookupName = contactMode ? '' : name
  const lookupEmail = EMAIL_RE.test(email) ? email : ''
  const firstNameLabel = company ? 'Company name' : 'Full name'
  const dirty = (Object.keys(initial) as (keyof Fields)[]).some((key) => fields[key] !== initial[key])

  useEffect(() => {
    const timer = window.setTimeout(() => setLookup({ name: lookupName, email: lookupEmail }), 300)
    return () => window.clearTimeout(timer)
  }, [lookupName, lookupEmail])

  function duplicateQuery(values: Lookup) {
    return {
      queryKey: ['crm', user?.id, org, 'new-client-duplicate', contactClient, values.name, values.email],
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const { data, error } = await supabase.rpc('crm_client_duplicate', {
          p_org: org, p_name: values.name, p_email: values.email, p_client: contactClient,
        }).abortSignal(signal)
        if (error) throw error
        return data as Duplicate | null
      },
      retry: false,
      staleTime: 0,
    }
  }

  const duplicateResult = useQuery({
    ...duplicateQuery(lookup),
    enabled: Boolean(user && (lookup.name || lookup.email)),
  })
  const currentLookup = lookup.name === lookupName && lookup.email === lookupEmail
  const warning = currentLookup ? duplicateResult.data : null
  const canUse = warning && (contactMode ? Boolean(warning.contactId) : Boolean(warning.clientId))

  function change<Key extends keyof Fields>(key: Key, value: Fields[Key]) {
    setFields((current) => ({
      ...current, [key]: value,
      ...(key === 'kind' && value === 'individual' && !current.name.trim() && origin.kind === 'enquiry'
        ? { name: origin.enquiry.name } : {}),
    }))
    if (key === 'email') setEmailError('')
    setError('')
  }

  async function finish(existing?: Duplicate) {
    if (busyRef.current) return
    if (!existing) {
      if (!name) return
      if ((email || contactMode) && !EMAIL_RE.test(email)) {
        setEmailError(contactMode && !email ? 'Add an email to invite this contact.' : 'Enter a valid email address.')
        return
      }
    }

    busyRef.current = true
    setBusy(true)
    setError('')
    try {
      if (!existing && (!currentLookup || duplicateResult.isPending) && (lookupName || lookupEmail)) {
        const latest = { name: lookupName, email: lookupEmail }
        const pendingWarning = await cache.fetchQuery(duplicateQuery(latest)).catch(() => null)
        if (pendingWarning) { setLookup(latest); return }
      }

      if (origin.kind === 'directory' && existing?.clientId) {
        onClient?.(existing.clientId)
        return
      }

      const data = { kind: fields.kind, name, contact_name: company ? fields.contactName.trim() : null, email, phone: fields.phone.trim() }
      if (origin.kind === 'access') {
        const savedEmail = await crmRpc<string>('crm_add_invite_contact', {
          p_org: org, p_client: origin.client.id, p_data: data, p_existing_contact: existing?.contactId ?? null,
        })
        void cache.invalidateQueries({ queryKey: ['crm'] })
        toast.success('Contact added')
        onContact?.(savedEmail)
      } else {
        const id = await crmRpc<string>('crm_create_client', {
          p_org: org, p_workspace: (origin.kind === 'directory' ? origin.workspace : origin.enquiry.workspace_id) || null,
          p_data: data, p_enquiry: origin.kind === 'enquiry' ? origin.enquiry.id : null,
          p_enquiry_expected: origin.kind === 'enquiry' ? origin.enquiry.updated_at : null,
          p_existing_client: existing?.clientId ?? null,
        })
        void cache.invalidateQueries({ queryKey: ['crm'] })
        toast.success(existing ? 'Client linked' : 'Client created')
        onClient?.(id)
      }
    } catch (failure) {
      setError(crmError(failure, contactMode ? 'Could not add this contact.' : 'Could not create this client.'))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void finish()
  }

  const contactFields = <div className="crm-new-client-contact-fields">
    <label className="crm-field">
      <span>Email</span>
      <input type="email" readOnly={busy} autoComplete="email" value={fields.email} maxLength={254} aria-invalid={Boolean(emailError)}
        aria-describedby={emailError ? formId + '-email-error' : undefined} onChange={(event) => change('email', event.target.value)} />
      {emailError && <small id={formId + '-email-error'} className="crm-error" role="alert">{emailError}</small>}
    </label>
    <label className="crm-field">
      <span className="crm-new-client-phone-label">Phone <small>Optional</small></span>
      <input type="tel" readOnly={busy} autoComplete="tel" value={fields.phone} maxLength={40} onChange={(event) => change('phone', event.target.value)} />
    </label>
  </div>

  return <Modal size="md" title={contactMode ? 'Add contact' : 'New client'}
    subtitle={contactMode ? 'Add someone to ' + origin.client.name + ' before inviting them to a project.'
      : 'Add the basics now. Website, notes and more contacts can go on the client page.'}
    className="lign-warm crm-new-client-modal" overlayClassName="crm-new-client-overlay" onClose={onClose}
    initialFocusRef={nameRef} dirty={dirty} dismissDisabled={busy}
    discardConfirmation={{ title: contactMode ? 'Discard this contact?' : 'Discard this client?', description: 'The details you entered will be lost.',
      confirmLabel: 'Discard', tone: 'danger' }}
    footer={<><DialogClose data-modal-cancel type="button" disabled={busy}>Cancel</DialogClose>
      <button type="submit" form={formId} data-modal-primary disabled={!name || busy}>
        {busy ? 'Saving…' : contactMode ? 'Add contact' : 'Create client'}
      </button></>}>
    <form id={formId} className="crm-new-client-form" noValidate onSubmit={submit} aria-busy={busy}>
      {!contactMode && <fieldset className="crm-new-client-kind" role="radiogroup" aria-label="Client type" disabled={busy}>
        {([{ value: 'company', label: 'Company', Icon: Building2 }, { value: 'individual', label: 'Individual', Icon: UserRound }] as const).map(({ value, label, Icon }) =>
          <label key={value}>
            <input type="radio" name={formId + '-kind'} checked={fields.kind === value} onChange={() => change('kind', value)} />
            <span><Icon size={17} aria-hidden="true" />{label}</span>
          </label>)}
      </fieldset>}
      <div className="crm-new-client-name">
        <label className="crm-field">
          <span>{firstNameLabel}</span>
          <input ref={nameRef} readOnly={busy} autoComplete="off" required maxLength={160} value={fields.name}
            onChange={(event) => change('name', event.target.value)} />
        </label>
        {warning && <div className="crm-new-client-duplicate" role="status">
          <Avatar name={warning.clientName ?? warning.contactName} square={warning.clientKind === 'company'} />
          <span>{warning.kind === 'email' ? <>
            <strong>{warning.email}</strong> belongs to {warning.contactName}{warning.clientName && ' at ' + warning.clientName}
          </> : <><strong>{warning.clientName}</strong> already exists · {warning.contactCount} {warning.contactCount === 1 ? 'contact' : 'contacts'}</>}</span>
          {canUse && <button type="button" className="management-button" disabled={busy} onClick={() => void finish(warning)}>Use existing</button>}
        </div>}
      </div>
      <div className="crm-new-client-contact">
        {company ? <section className="crm-new-client-contact-group" aria-labelledby={formId + '-primary'}>
          <h3 id={formId + '-primary'}>Primary contact</h3>
          <label className="crm-field"><span>Name</span>
            <input readOnly={busy} autoComplete="off" value={fields.contactName} maxLength={120} onChange={(event) => change('contactName', event.target.value)} />
          </label>
          {contactFields}
        </section> : contactFields}
        <p className="crm-new-client-help">{contactMode ? 'An email is required to send a project invitation.' : 'Add an email so you can invite them to projects later.'}</p>
      </div>
      {error && <p className="crm-error" role="alert">{error}</p>}
    </form>
  </Modal>
}
