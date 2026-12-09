import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { SelectPopup, SelectOptionRow } from '@/ui/select'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, Plus } from 'lucide-react'
import { useSession } from '@/auth/SessionProvider'
import { useOrganizationDesignProfile, studioDisciplines } from '@/features/organization/designProfile'
import { defaultRegional, useStudioPreferences } from '@/features/organization/preferences'
import { InvitePicker } from '@/features/access/InvitePicker'
import { DialogClose, Modal, useConfirm } from '@/ui/dialog'
import type { WorkspaceRow } from '@/shell/queries'
import { Avatar, CrmSelect } from './controls'
import { Field } from './EnquiryFields'
import { normalizeContactPhone } from './contactPhone'
import { dateKey } from './enquiryPresentation'
import { enquirySources, useEnquiryAssignees, useEnquiryPeople, type EnquiryClient, type EnquiryContact, type EnquirySource } from './enquiryFormQueries'
import { crmError, crmRpc, type Client, type ClientKind } from './queries'

type Linked = { id: string; name: string; kind: ClientKind }
type Duplicate = { clientId: string | null; clientName: string | null; clientKind: ClientKind | null; contactId?: string; contactName?: string }
type Person = { name: string; email: string; phone: string; company: string }
const blankPerson: Person = { name: '', email: '', phone: '', company: '' }
const presets = [{ label: 'Tomorrow', days: 1 }, { label: 'In 3 days', days: 3 }, { label: 'Next week', days: 7 }]
const discard = { title: 'Discard this enquiry?', description: 'The details you entered will be lost.', confirmLabel: 'Discard', tone: 'danger' as const }

function useDebounced<T>(value: T) {
  const [current, setCurrent] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setCurrent(value), 300)
    return () => window.clearTimeout(timer)
  }, [value])
  return current
}

function FromPicker({ org, search, setSearch, inputRef, disabled, onClient, onContact, onPerson }: {
  org: string; search: string; setSearch: (value: string) => void; inputRef: React.RefObject<HTMLInputElement>;
  disabled: boolean; onClient: (client: EnquiryClient) => void; onContact: (contact: EnquiryContact) => void; onPerson: () => void
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const needle = useDebounced(search.trim())
  const people = useEnquiryPeople(org, needle, undefined, open)
  const data = needle === search.trim() ? people.data : undefined
  const entries = [
    ...(data?.clients ?? []).map((client) => ({
      id: 'client:' + client.id, name: client.name, detail: client.contactCount + (client.contactCount === 1 ? ' contact' : ' contacts'),
      avatar: <Avatar name={client.name} square={client.kind === 'company'} />, action: () => onClient(client),
    })),
    ...(data?.contacts ?? []).map((contact) => ({
      id: contact.clientId + ':' + contact.id, name: contact.name, detail: contact.clientName,
      avatar: <Avatar name={contact.name} />, action: () => onContact(contact),
    })),
    { id: 'new', name: search.trim() ? 'New person: “' + search.trim() + '”' : 'New person', detail: '', avatar: <Plus size={16} />, action: onPerson },
  ]
  function pick(index: number) { entries[index]?.action(); setOpen(false); setActive(-1) }
  function shortcuts(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setOpen(true)
      const next = event.key === 'ArrowDown' ? (active + 1) % entries.length : active <= 0 ? entries.length - 1 : active - 1
      setActive(next)
      document.getElementById(id + '-' + next)?.scrollIntoView({ block: 'nearest' })
    } else if (open && (event.key === 'Home' || event.key === 'End') && active >= 0) {
      event.preventDefault()
      const index = event.key === 'Home' ? 0 : entries.length - 1
      setActive(index)
      document.getElementById(id + '-' + index)?.scrollIntoView({ block: 'nearest' })
    } else if (event.key === 'Enter' && open) {
      event.preventDefault()
      pick(active >= 0 ? active : entries.length - 1)
    }
  }
  return <Popover.Root open={open} onOpenChange={(next) => { setOpen(next); if (!next) setActive(-1) }}>
    <label className="crm-field">From
      <Popover.Anchor asChild>
        <input ref={inputRef} role="combobox" aria-expanded={open} aria-controls={id} aria-autocomplete="list"
          aria-activedescendant={open && entries[active] ? id + '-' + active : undefined}
          className="select-text-field" data-state={open ? 'open' : 'closed'} disabled={disabled} autoComplete="off"
          value={search} maxLength={120} placeholder="Search clients or type a new name"
          onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onKeyDown={shortcuts}
          onChange={(event) => { setSearch(event.target.value); setActive(-1); setOpen(true) }} />
      </Popover.Anchor>
    </label>
    <SelectPopup onOpenAutoFocus={(event) => event.preventDefault()} onCloseAutoFocus={(event) => event.preventDefault()}
      onInteractOutside={(event) => { if (event.target === inputRef.current) event.preventDefault() }}>
      {people.isError && <small role="status" className="select-empty">Could not search clients. You can still add a new person.</small>}
      <div id={id} role="listbox" aria-label="Clients and contacts" className="select-options">
        {entries.map((entry, index) => <SelectOptionRow key={entry.id} id={id + '-' + index}
          option={{ value: entry.id, label: entry.name, description: entry.detail, icon: entry.avatar }}
          highlighted={active === index} onMouseDown={(event) => event.preventDefault()} onClick={() => pick(index)} />)}
      </div>
    </SelectPopup>
  </Popover.Root>
}

export function NewEnquiryModal({ org, workspaces, forClient, close, saved }: {
  org: string; workspaces: WorkspaceRow[]; forClient?: Client; close: () => void; saved: (id: string, another: boolean, beforeOpen?: () => Promise<boolean>) => void
}) {
  const { user } = useSession()
  const formId = useId()
  const from = useRef<HTMLInputElement>(null)
  const name = useRef<HTMLInputElement>(null)
  const running = useRef(false)
  const confirm = useConfirm()
  const hasDraft = useRef(false)
  const retained = useRef<{ source: EnquirySource; assignee?: string; followUp: string; client?: string }>({ source: 'call', followUp: '', client: forClient?.id })
  const request = useRef(crypto.randomUUID())
  const [search, setSearch] = useState('')
  const [client, setClient] = useState<Linked | undefined>(forClient)
  const [contactId, setContactId] = useState('')
  const [contactName, setContactName] = useState('')
  const [person, setPerson] = useState<Person>()
  const [title, setTitle] = useState<string>()
  const [projectType, setProjectType] = useState('')
  const [source, setSource] = useState<EnquirySource>('call')
  const [needs, setNeeds] = useState('')
  const [value, setValue] = useState('')
  const [editingValue, setEditingValue] = useState(false)
  const [followUp, setFollowUp] = useState('')
  const [preset, setPreset] = useState<number>()
  const [assignee, setAssignee] = useState<string>()
  const [workspace, setWorkspace] = useState('')
  const [details, setDetails] = useState(false)
  const [timeline, setTimeline] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const profile = useOrganizationDesignProfile(org)
  const studio = useStudioPreferences(org)
  const assignees = useEnquiryAssignees(org)
  const contacts = useEnquiryPeople(org, '', client?.id, Boolean(client))
  const currentAssignee = assignee ?? user?.id ?? ''
  const disciplines = studioDisciplines(profile.data).active
  const typeLabel = disciplines.find(({ id }) => id === projectType)?.label
  const nameValue = (contactName || client?.name || person?.name || '').trim()
  const autoTitle = nameValue ? (typeLabel ? nameValue + ' · ' + typeLabel : nameValue + ' enquiry').slice(0, 120) : ''
  const titleValue = title ?? autoTitle
  const currency = studio.data?.regional.currency || defaultRegional.currency
  const displayLocale = currency === 'INR' ? 'en-IN' : undefined
  const currencySymbol = new Intl.NumberFormat(displayLocale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
    .formatToParts(0).find(({ type }) => type === 'currency')?.value ?? currency
  const displayedValue = value && !editingValue ? new Intl.NumberFormat(displayLocale, { maximumFractionDigits: 2 }).format(Number(value)) : value
  const canSave = Boolean(nameValue && titleValue.trim() && !busy && (!value || studio.isSuccess && Number.isFinite(Number(value))))
  const dirty = Boolean(search || person?.name || person?.email || person?.phone || person?.company || client?.id !== retained.current.client
    || contactId || title !== undefined || projectType || source !== retained.current.source || needs || value
    || followUp !== retained.current.followUp || assignee !== retained.current.assignee || workspace || timeline)
  useEffect(() => { hasDraft.current = dirty }, [dirty])
  const duplicateInput = JSON.stringify([person?.company.trim() || '', person?.name.trim() || '', person?.email.trim().toLowerCase() || ''])
  const duplicateQuery = useDebounced(duplicateInput)
  const [duplicateCompany, duplicateName, duplicateEmail] = JSON.parse(duplicateQuery) as [string, string, string]
  const duplicate = useQuery({
    enabled: Boolean(person && (duplicateCompany || duplicateName || duplicateEmail)),
    queryKey: ['crm', org, user?.id, 'enquiry-duplicate', duplicateQuery],
    queryFn: async () => {
      const matched = duplicateEmail ? await crmRpc<Duplicate | null>('crm_client_duplicate', {
        p_org: org, p_name: '', p_email: duplicateEmail, p_client: null,
      }) : null
      if (matched?.clientId) return matched
      for (const candidate of new Set([duplicateCompany, duplicateName])) {
        if (!candidate) continue
        const result = await crmRpc<Duplicate | null>('crm_client_duplicate', { p_org: org, p_name: candidate, p_email: '', p_client: null })
        if (result?.clientId) return result
      }
      return null
    },
  })
  const suggestion = person && duplicateInput === duplicateQuery ? duplicate.data : null

  function link(next: Linked, nextContact?: { id: string; name: string }) {
    setClient(next)
    setContactId(nextContact?.id ?? '')
    setContactName(nextContact?.name ?? '')
    setPerson(undefined)
    setSearch('')
  }
  function changeFrom() {
    setClient(undefined); setContactId(''); setContactName(''); setPerson(undefined); setSearch('')
    requestAnimationFrame(() => from.current?.focus())
  }
  function updatePerson(key: keyof Person, text: string) {
    setPerson((current) => current ? { ...current, [key]: text } : current)
  }
  function chooseDate(days: number) {
    const date = new Date()
    date.setDate(date.getDate() + days)
    setFollowUp(dateKey(date))
    setPreset(days)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSave || running.current) return
    const another = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('data-another') === 'true'
    running.current = true
    setBusy(true)
    setError('')
    try {
      const id = await crmRpc<string>('crm_create_enquiry', {
        p_org: org, p_request: request.current, p_data: {
          client_id: client?.id ?? null, contact_id: contactId || null,
          name: person?.name, email: person?.email, phone: normalizeContactPhone(person?.phone ?? '', studio.data?.regional),
          company: person?.company, title: titleValue.trim(), project_type: projectType, requirements: needs,
          estimated_value: value, follow_up_on: followUp, source, assigned_user_id: currentAssignee || null,
          workspace_id: workspace, timeline,
        },
      })
      if (another) {
        request.current = crypto.randomUUID()
        changeFrom()
        setTitle(undefined); setProjectType(''); setNeeds(''); setValue(''); setEditingValue(false)
        setWorkspace(''); setTimeline(''); setDetails(false)
        const nextFollowUp = preset === undefined ? '' : followUp
        setFollowUp(nextFollowUp)
        retained.current = { source, assignee, followUp: nextFollowUp }
        hasDraft.current = false
      }
      saved(id, another, another ? async () => !hasDraft.current || await confirm(discard) : undefined)
    } catch (failure) { setError(crmError(failure, 'Could not add the enquiry. Check the details and try again.')) }
    finally { running.current = false; setBusy(false) }
  }

  return <Modal size="md" className="lign-warm crm-new-enquiry-modal" title="New enquiry"
    subtitle="Log a call, email or referral. You can add more later." initialFocusRef={from} onClose={close}
    dirty={dirty} discardConfirmation={discard} dismissDisabled={busy} footer={<>
      <button type="submit" className="crm-enquiry-add-another" form={formId} data-variant="text" data-another="true" disabled={!canSave}>Save and add another</button>
      <DialogClose type="button" disabled={busy}>Cancel</DialogClose>
      <button type="submit" form={formId} data-modal-primary disabled={!canSave}>{busy ? 'Saving…' : 'Add enquiry'}</button>
    </>}>
    <form id={formId} className="crm-fields crm-new-enquiry-fields" onSubmit={submit}>
      <button type="submit" hidden disabled={!canSave} />
      {client ? <div className="crm-field">
        <span>From</span>
        <div className="crm-enquiry-client-chip"><Avatar name={client.name} square={client.kind === 'company'} /><strong>{client.name}</strong>
          <button type="button" className="auth-link" disabled={busy} onClick={changeFrom}>Change</button>
        </div>
        <CrmSelect label="Contact" value={contactId} disabled={busy || !contacts.data} options={[
          { value: '', label: 'Contact (optional)' }, ...(contacts.data?.contacts ?? []).map((entry) => ({
            value: entry.id, label: entry.name + (entry.email ? ' · ' + entry.email : ''),
          })),
        ]} onChange={(id) => { setContactId(id); setContactName(contacts.data?.contacts.find((entry) => entry.id === id)?.name ?? '') }} />
      </div> : person ? <div className="crm-field">
        <div className="crm-enquiry-person-heading"><span>From</span><button type="button" className="auth-link" disabled={busy} onClick={changeFrom}>Change</button></div>
        <div className="crm-enquiry-person">
          <Field label="Name"><input ref={name} name="name" required maxLength={120} value={person.name} onChange={(event) => updatePerson('name', event.target.value)} readOnly={busy} /></Field>
          <div className="crm-field-pair">
            <Field label="Email"><input type="email" maxLength={254} value={person.email} onChange={(event) => updatePerson('email', event.target.value)} readOnly={busy} /></Field>
            <Field label="Phone"><input type="tel" maxLength={40} value={person.phone} onChange={(event) => updatePerson('phone', event.target.value)} readOnly={busy} /></Field>
          </div>
          <Field label="Company (optional)"><input maxLength={160} value={person.company} onChange={(event) => updatePerson('company', event.target.value)} readOnly={busy} /></Field>
          {suggestion?.clientId && suggestion.clientName && <div className="crm-contact-warning">
            <span>Existing {suggestion.contactName ? 'contact' : 'client'}</span>
            <button type="button" className="management-button" onClick={() => {
              if (!suggestion.clientId || !suggestion.clientName || !suggestion.clientKind) return
              link({ id: suggestion.clientId, name: suggestion.clientName, kind: suggestion.clientKind },
                suggestion.contactId && suggestion.contactName ? { id: suggestion.contactId, name: suggestion.contactName } : undefined)
            }}>Link to {suggestion.clientName}</button>
          </div>}
        </div>
      </div> : <FromPicker org={org} search={search} setSearch={setSearch} inputRef={from} disabled={busy}
        onClient={(client) => link(client)}
        onContact={(contact) => link({ id: contact.clientId, name: contact.clientName, kind: contact.clientKind }, contact)}
        onPerson={() => { setPerson({ ...blankPerson, name: search.trim() }); setSearch(''); requestAnimationFrame(() => name.current?.focus()) }} />}
      <div className="crm-field"><label htmlFor={formId + '-title'}>Title</label>
        <input id={formId + '-title'} value={titleValue} required maxLength={120} onChange={(event) => setTitle(event.target.value)}
          readOnly={busy} aria-describedby={title === undefined && autoTitle ? formId + '-title-help' : undefined} />
        {title === undefined && autoTitle && <small id={formId + '-title-help'}>Auto-filled; edit if you like</small>}
      </div>
      <div className="crm-field-pair">
        <div className="crm-field"><span>Project type</span><CrmSelect label="Project type" value={projectType} disabled={busy || profile.isPending}
          options={[{ value: '', label: 'Select a type (optional)' }, ...disciplines.map(({ id, label }) => ({ value: id, label }))]} onChange={setProjectType} /></div>
        <div className="crm-field"><span>Source</span><CrmSelect label="Source" value={source} disabled={busy}
          options={enquirySources.map(([value, label]) => ({ value, label }))} onChange={setSource} /></div>
      </div>
      <Field label="What do they need?"><textarea rows={3} maxLength={5000} value={needs} placeholder="e.g. Fit-out for a 1,200 sq ft café, opening in spring"
        onChange={(event) => setNeeds(event.target.value)} readOnly={busy} /></Field>
      <div className="crm-field-pair">
        <Field label="Estimated value"><span className="crm-enquiry-value"><span aria-hidden="true">{currencySymbol}</span>
          <input inputMode="decimal" value={displayedValue} maxLength={19} title={currency} onFocus={() => setEditingValue(true)} onBlur={() => setEditingValue(false)}
            onChange={(event) => { const next = event.target.value.replace(/,/g, ''); if (/^\d{0,15}(?:\.\d{0,2})?$/.test(next)) setValue(next) }} readOnly={busy} /></span></Field>
        <div><Field label="Follow-up"><input type="date" value={followUp} onChange={(event) => { setPreset(undefined); setFollowUp(event.target.value) }} readOnly={busy} /></Field>
          <div className="crm-enquiry-presets">{presets.map(({ label, days }) =>
            <button type="button" key={days} disabled={busy} aria-pressed={preset === days} onClick={() => chooseDate(days)}>{label}</button>)}</div>
        </div>
      </div>
      <InvitePicker label="Assigned to" searchLabel="Search studio members" value={currentAssignee} disabled={busy || assignees.isPending} choices={[
        { id: '', name: 'Unassigned' }, ...(assignees.data ?? []).map((member) => ({
          id: member.id, name: member.name + (member.id === user?.id ? ' (you)' : ''), icon: <Avatar name={member.name} />,
        })),
      ]} onChange={setAssignee} />
      <details open={details} onToggle={(event) => setDetails(event.currentTarget.open)} className="crm-enquiry-more">
        <summary><ChevronDown size={16} aria-hidden="true" /> More details</summary>
        <div className="crm-fields">
          <div className="crm-field"><span>Workspace</span><CrmSelect label="Workspace" value={workspace} disabled={busy}
            options={[{ value: '', label: 'Decide later' }, ...workspaces.map(({ id, name }) => ({ value: id, label: name }))]} onChange={setWorkspace} /></div>
          <Field label="Timeline"><input value={timeline} maxLength={200} placeholder="e.g. Open by September" onChange={(event) => setTimeline(event.target.value)} readOnly={busy} /></Field>
        </div>
      </details>
      {error && <p className="crm-error" role="alert">{error}</p>}
    </form>
  </Modal>
}
