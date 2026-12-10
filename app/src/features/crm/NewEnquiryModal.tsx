import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { SelectPopup, SelectOptionRow } from '@/ui/select'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ChevronDown, Search } from 'lucide-react'
import { useSession } from '@/auth/SessionProvider'
import { useOrganizationDesignProfile, studioDisciplines } from '@/features/organization/designProfile'
import { defaultRegional, useStudioPreferences } from '@/features/organization/preferences'
import { InvitePicker } from '@/features/access/InvitePicker'
import { DatePicker } from '@/ui/DatePicker'
import { DialogClose, Modal, useConfirm } from '@/ui/dialog'
import type { WorkspaceRow } from '@/shell/queries'
import { Avatar, CrmSelect } from './controls'
import { Field } from './EnquiryFields'
import { normalizeContactPhone } from './contactPhone'
import { enquirySources, findEnquiryMatch, validateEnquiryPerson, useEnquiryAssignees, useEnquiryPeople, type EnquiryClient, type EnquiryContact, type EnquirySource } from './enquiryFormQueries'
import { crmError, crmRpc, type Client, type ClientKind } from './queries'

type Linked = { id: string; name: string; kind: ClientKind }
type Person = { name: string; email: string; phone: string; company: string }
const blankPerson: Person = { name: '', email: '', phone: '', company: '' }
function studioToday(timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date())
  return ['year', 'month', 'day'].map((part) => parts.find(({ type }) => type === part)?.value).join('-')
}

function followUpDate(today: string, days: number) {
  const date = new Date(today + 'T00:00:00Z')
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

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

function FromPicker({ inputId, org, search, setSearch, inputRef, disabled, onClient, onContact }: {
  inputId: string; org: string; search: string; setSearch: (value: string) => void; inputRef: React.RefObject<HTMLInputElement>;
  disabled: boolean; onClient: (client: EnquiryClient) => void; onContact: (contact: EnquiryContact) => void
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
  ]
  function pick(index: number) { entries[index]?.action(); setOpen(false); setActive(-1) }
  function shortcuts(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setOpen(true)
      if (!entries.length) return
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
      pick(active >= 0 ? active : 0)
    }
  }
  return <Popover.Root open={open} onOpenChange={(next) => { setOpen(next); if (!next) setActive(-1) }}>
    <Popover.Anchor asChild>
      <input id={inputId} ref={inputRef} role="combobox" aria-expanded={open} aria-controls={id} aria-autocomplete="list"
        aria-activedescendant={open && entries[active] ? id + '-' + active : undefined}
        className="select-text-field" data-state={open ? 'open' : 'closed'} disabled={disabled} autoComplete="off"
        value={search} maxLength={120} placeholder="Search clients or contacts"
        onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onKeyDown={shortcuts}
        onChange={(event) => { setSearch(event.target.value); setActive(-1); setOpen(true) }} />
    </Popover.Anchor>
    <SelectPopup onOpenAutoFocus={(event) => event.preventDefault()} onCloseAutoFocus={(event) => event.preventDefault()}
      onInteractOutside={(event) => { if (event.target === inputRef.current) event.preventDefault() }}>
      {!entries.length && <p role="status" className="select-empty">{people.isError ? 'Could not search clients.' : people.isFetching || needle !== search.trim() ? 'Searching…' : 'No matching clients or contacts.'}</p>}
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
  const form = useRef<HTMLFormElement>(null)
  const from = useRef<HTMLInputElement>(null)
  const name = useRef<HTMLInputElement>(null)
  const fromPanel = useRef<HTMLDivElement>(null)
  const clientChange = useRef<HTMLButtonElement>(null)
  const identityId = formId + '-identity'
  const fromHeight = useRef<number>()
  const running = useRef(false)
  const confirm = useConfirm()
  const hasDraft = useRef(false)
  const retained = useRef<{ source: EnquirySource; assignee?: string; followUp: string; client?: string }>({ source: 'call', followUp: '', client: forClient?.id })
  const request = useRef(crypto.randomUUID())
  const [search, setSearch] = useState('')
  const [existing, setExisting] = useState(Boolean(forClient))
  const [client, setClient] = useState<Linked | undefined>(forClient)
  const [contactId, setContactId] = useState('')
  const [contactName, setContactName] = useState('')
  const [person, setPerson] = useState<Person>(blankPerson)
  const [visited, setVisited] = useState<Partial<Record<keyof Person, boolean>>>({})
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
  const [location, setLocation] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [contentBelow, setContentBelow] = useState(false)
  const profile = useOrganizationDesignProfile(org)
  const studio = useStudioPreferences(org)
  const assignees = useEnquiryAssignees(org)
  const contacts = useEnquiryPeople(org, '', client?.id, Boolean(client))
  const currentAssignee = assignee ?? user?.id ?? ''
  const disciplines = studioDisciplines(profile.data).active
  const typeLabel = disciplines.find(({ id }) => id === projectType)?.label
  const companyName = person.company.trim()
  const isCompany = existing ? client?.kind === 'company' : Boolean(companyName)
  const clientLabel = existing ? client?.name ?? '' : companyName || person.name.trim()
  const titleSuggestion = isCompany ? (typeLabel && clientLabel ? `${typeLabel} · ${clientLabel}` : '') : clientLabel
  const suggestedTitle = titleSuggestion.slice(0, 120).trimEnd()
  const suggestionSource = isCompany ? 'project type and company' : 'contact name'
  const titleValue = title ?? suggestedTitle
  const timeZone = studio.data?.regional.timeZone || defaultRegional.timeZone
  const today = studioToday(timeZone)
  const currency = studio.data?.regional.currency || defaultRegional.currency
  const displayLocale = currency === 'INR' ? 'en-IN' : undefined
  const currencySymbol = new Intl.NumberFormat(displayLocale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
    .formatToParts(0).find(({ type }) => type === 'currency')?.value ?? currency
  const displayedValue = value && !editingValue ? new Intl.NumberFormat(displayLocale, { maximumFractionDigits: 2 }).format(Number(value)) : value
  const personErrors = validateEnquiryPerson(person)
  const canSave = Boolean((existing ? client : !Object.values(personErrors).some(Boolean)) && titleValue.trim() && !busy && (!value || studio.isSuccess && Number.isFinite(Number(value))))
  const dirty = Boolean(search || person.name || person.email || person.phone || person.company || client?.id !== retained.current.client
    || contactId || title !== undefined || projectType || source !== retained.current.source || needs || value
    || followUp !== retained.current.followUp || assignee !== retained.current.assignee || workspace || timeline || location)
  useEffect(() => { hasDraft.current = dirty }, [dirty])
  const duplicateInput = JSON.stringify([person.company.trim(), person.name.trim(), person.email.trim().toLowerCase()])
  const duplicateQuery = useDebounced(duplicateInput)
  const [duplicateCompany, duplicateName, duplicateEmail] = JSON.parse(duplicateQuery) as [string, string, string]
  const duplicate = useQuery({
    enabled: Boolean(!existing && (duplicateCompany || duplicateName || duplicateEmail)),
    queryKey: ['crm', org, user?.id, 'enquiry-duplicate', duplicateQuery],
    queryFn: () => findEnquiryMatch(org, { company: duplicateCompany, name: duplicateName, email: duplicateEmail }),
  })
  const suggestion = !existing && duplicateInput === duplicateQuery ? duplicate.data : null

  useEffect(() => {
    const content = form.current
    const body = content?.parentElement
    if (!body || !content) return
    const update = () => setContentBelow(body.scrollHeight - body.scrollTop - body.clientHeight > 1)
    const resize = new ResizeObserver(update)
    resize.observe(body)
    resize.observe(content)
    body.addEventListener('scroll', update, { passive: true })
    update()
    return () => {
      resize.disconnect()
      body.removeEventListener('scroll', update)
    }
  }, [])

  useLayoutEffect(() => {
    const panel = fromPanel.current
    const previous = fromHeight.current
    fromHeight.current = undefined
    if (panel && previous !== undefined && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const animation = panel.animate(
        [{ height: previous + 'px', overflow: 'clip' }, { height: panel.offsetHeight + 'px', overflow: 'clip' }],
        { duration: 150, easing: 'ease-out' },
      )
      return () => animation.cancel()
    }
  }, [existing])

  function link(next: Linked, nextContact?: { id: string; name: string }) {
    if (!existing) fromHeight.current = fromPanel.current?.getBoundingClientRect().height
    setExisting(true)
    setClient(next)
    setContactId(nextContact?.id ?? '')
    setContactName(nextContact?.name ?? '')
    setSearch('')
    requestAnimationFrame(() => clientChange.current?.focus({ preventScroll: true }))
  }
  function clearClient() {
    setClient(undefined)
    setContactId('')
    setContactName('')
    setSearch('')
  }
  function switchFrom() {
    fromHeight.current = fromPanel.current?.getBoundingClientRect().height
    clearClient()
    setExisting(!existing)
    requestAnimationFrame(() => (existing ? name : from).current?.focus({ preventScroll: true }))
  }
  function changeClient() {
    clearClient()
    requestAnimationFrame(() => from.current?.focus({ preventScroll: true }))
  }
  function updatePerson(key: keyof Person, text: string) {
    setPerson((current) => ({ ...current, [key]: text }))
  }

  function personErrorProps(field: 'name' | 'email' | 'phone') {
    const showError = visited[field] && personErrors[field]
    return {
      onBlur: () => setVisited((current) => ({ ...current, [field]: true })),
      'aria-invalid': showError ? true : undefined,
      'aria-describedby': showError ? formId + '-error-' + field : undefined,
    }
  }

  function personError(field: 'name' | 'email' | 'phone') {
    return visited[field] && personErrors[field] &&
      <p id={formId + '-error-' + field} className="crm-error crm-enquiry-field-error" role="alert">{personErrors[field]}</p>
  }

  function matchSuggestion(field: 'name' | 'email' | 'company') {
    if (suggestion?.field !== field) return null
    const { clientId, clientName, clientKind, contactId, contactName } = suggestion
    if (!clientId || !clientName || !clientKind) return null
    return <div className="crm-contact-warning crm-enquiry-match" role="status">
      <span>Looks like {contactName && <><strong>{contactName}</strong> at </>}<strong>{clientName}</strong></span>
      <button type="button" className="management-button" disabled={busy} onClick={() =>
        link({ id: clientId, name: clientName, kind: clientKind }, contactId && contactName ? { id: contactId, name: contactName } : undefined)}>
        Use existing
      </button>
    </div>
  }


  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSave || running.current) return
    if (followUp && followUp < studioToday(timeZone)) {
      setError('Choose today or a future date for the follow-up.')
      return
    }
    const another = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('data-another') === 'true'
    running.current = true
    setBusy(true)
    setError('')
    try {
      const id = await crmRpc<string>('crm_create_enquiry', {
        p_org: org, p_request: request.current, p_data: {
          ...(existing ? { client_id: client?.id, contact_id: contactId || null } : {
            name: person.name, email: person.email, company: person.company,
            phone: normalizeContactPhone(person.phone, studio.data?.regional),
          }),
          title: titleValue.trim(), project_type: projectType, requirements: needs,
          estimated_value: value, follow_up_on: followUp, source, assigned_user_id: currentAssignee || null,
          workspace_id: workspace, timeline, location,
        },
      })
      if (another) {
        request.current = crypto.randomUUID()
        clearClient()
        setExisting(false)
        setPerson(blankPerson)
        setVisited({})
        requestAnimationFrame(() => {
          form.current?.parentElement?.scrollTo(0, 0)
          name.current?.focus({ preventScroll: true })
        })
        setTitle(undefined); setProjectType(''); setNeeds(''); setValue(''); setEditingValue(false)
        setWorkspace(''); setTimeline(''); setLocation(''); setDetails(false)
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
    subtitle="Log a call, email or referral. You can add more later." initialFocusRef={forClient ? undefined : name} onClose={close}
    data-content-below={contentBelow || undefined} onOpenAutoFocus={() => form.current?.parentElement?.scrollTo(0, 0)}
    dirty={dirty} discardConfirmation={discard} dismissDisabled={busy} footer={<>
      <button type="submit" className="crm-enquiry-add-another" form={formId} data-variant="text" data-another="true" disabled={!canSave}>Save and add another</button>
      <DialogClose type="button" disabled={busy}>Cancel</DialogClose>
      <button type="submit" form={formId} data-modal-primary disabled={!canSave}>{busy ? 'Saving…' : 'Add enquiry'}</button>
    </>}>
    <form ref={form} id={formId} className="crm-fields crm-new-enquiry-fields" onSubmit={submit}>
      <button type="submit" hidden disabled={!canSave} />
      <div ref={fromPanel} className="crm-enquiry-person">
        <div className="crm-enquiry-field-group">
          <div className="crm-field">
            <div className="crm-enquiry-label-row">
              {existing && client
                ? <span id={identityId}>Client</span>
                : <label htmlFor={identityId}>{existing ? 'Client' : 'Name'}</label>}
              <button type="button" className="auth-link" disabled={busy} onClick={switchFrom}>
                {existing ? <><ArrowLeft size={14} aria-hidden="true" /> New person instead</>
                  : <><Search size={14} aria-hidden="true" /> Existing client?</>}
              </button>
            </div>
            {existing ? client
              ? <div className="crm-enquiry-client-chip" role="group" aria-labelledby={identityId}>
                <Avatar name={contactName || client.name} square={!contactName && client.kind === 'company'} />
                <span><strong>{client.name}</strong>{contactName && <small>{contactName}</small>}</span>
                <button ref={clientChange} type="button" className="auth-link" disabled={busy} onClick={changeClient}>Change</button>
              </div>
              : <FromPicker inputId={identityId} org={org} search={search} setSearch={setSearch} inputRef={from} disabled={busy}
                onClient={(client) => link(client)}
                onContact={(contact) => link({ id: contact.clientId, name: contact.clientName, kind: contact.clientKind }, contact)} />
              : <input id={identityId} ref={name} name="name" required maxLength={120} value={person.name}
                onChange={(event) => updatePerson('name', event.target.value)} readOnly={busy} {...personErrorProps('name')} />}
          </div>
          {!existing && personError('name')}
          {!existing && matchSuggestion('name')}
        </div>
        {existing ? client && <div className="crm-field">
          <label htmlFor={formId + '-contact'}>Contact</label>
          <CrmSelect id={formId + '-contact'} label="Contact" value={contactId} disabled={busy || !contacts.data} options={[
            { value: '', label: 'Choose a contact (optional)' }, ...(contacts.data?.contacts ?? []).map((entry) => ({
              value: entry.id, label: entry.name, description: entry.email ?? undefined,
            })),
          ]} onChange={(id) => { setContactId(id); setContactName(contacts.data?.contacts.find((entry) => entry.id === id)?.name ?? '') }} />
        </div> : <>
          <div className="crm-enquiry-field-group">
            <div className="crm-field-pair">
              <div className="crm-enquiry-field-group">
                <Field label="Email"><input type="email" maxLength={254} value={person.email}
                  onChange={(event) => updatePerson('email', event.target.value)} readOnly={busy} {...personErrorProps('email')} /></Field>
                {personError('email')}
              </div>
              <div className="crm-enquiry-field-group">
                <Field label="Phone"><input type="tel" maxLength={40} value={person.phone}
                  onChange={(event) => updatePerson('phone', event.target.value)} readOnly={busy} {...personErrorProps('phone')} /></Field>
                {personError('phone')}
              </div>
            </div>
            {matchSuggestion('email')}
          </div>
          <div className="crm-enquiry-field-group">
            <Field label="Company (optional)"><input maxLength={160} value={person.company} onChange={(event) => updatePerson('company', event.target.value)} readOnly={busy} /></Field>
            {matchSuggestion('company')}
          </div>
        </>}
      </div>
      <div className="crm-field-pair">
        <div className="crm-field"><label htmlFor={formId + '-type'}>Project type</label><CrmSelect id={formId + '-type'} label="Project type" value={projectType} disabled={busy || profile.isPending}
          options={[{ value: '', label: 'Select a type (optional)' }, ...disciplines.map(({ id, label }) => ({ value: id, label }))]} onChange={setProjectType} /></div>
        <div className="crm-field"><label htmlFor={formId + '-source'}>Source</label><CrmSelect id={formId + '-source'} label="Source" value={source} disabled={busy}
          options={enquirySources.map(([value, label]) => ({ value, label }))} onChange={setSource} /></div>
      </div>
      <div className="crm-field">
        <label htmlFor={formId + '-title'}>Title</label>
        <input id={formId + '-title'} value={titleValue} required maxLength={120}
          placeholder="e.g. Northgate café fit-out" onChange={(event) => setTitle(event.target.value)}
          readOnly={busy} aria-describedby={formId + '-title-help'} />
        <small id={formId + '-title-help'}>
          {title === undefined && suggestedTitle ? `Suggested from the ${suggestionSource}. You can edit it.`
            : 'Give the work a short name. It will carry into the project.'}
        </small>
      </div>
      <Field label="What do they need?"><textarea rows={3} maxLength={5000} value={needs} placeholder="e.g. Fit-out for a 1,200 sq ft café, opening in spring"
        onChange={(event) => setNeeds(event.target.value)} readOnly={busy} /></Field>
      <div className="crm-field-pair">
        <Field label="Estimated value"><span className="crm-enquiry-value"><span aria-hidden="true">{currencySymbol}</span>
          <input inputMode="decimal" placeholder="0" value={displayedValue} maxLength={19} title={currency} onFocus={() => setEditingValue(true)} onBlur={() => setEditingValue(false)}
            onChange={(event) => { const next = event.target.value.replace(/,/g, ''); if (/^\d{0,15}(?:\.\d{0,2})?$/.test(next)) setValue(next) }} readOnly={busy} /></span></Field>
        <div className="crm-field">
          <label htmlFor={formId + '-follow-up'}>Follow-up</label>
          <DatePicker id={formId + '-follow-up'} label="Follow-up" value={followUp} today={today} disablePast disabled={busy}
            onChange={(date) => { setPreset(undefined); setFollowUp(date) }} />
          <div className="crm-enquiry-presets">{presets.map(({ label, days }) => {
            const date = followUpDate(today, days)
            return <button type="button" key={days} disabled={busy} aria-pressed={followUp === date}
              onClick={() => { setFollowUp(date); setPreset(days) }}>{label}</button>
          })}</div>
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
          <div className="crm-field"><label htmlFor={formId + '-workspace'}>Workspace</label><CrmSelect id={formId + '-workspace'} label="Workspace" value={workspace} disabled={busy}
            options={[{ value: '', label: 'Decide later' }, ...workspaces.map(({ id, name }) => ({ value: id, label: name }))]} onChange={setWorkspace} /></div>
          <Field label="Project location (optional)"><input value={location} maxLength={160}
            placeholder="e.g. Indiranagar, Bengaluru" onChange={(event) => setLocation(event.target.value)} readOnly={busy} /></Field>
          <Field label="Timeline"><input value={timeline} maxLength={200} placeholder="e.g. Open by September" onChange={(event) => setTimeline(event.target.value)} readOnly={busy} /></Field>
        </div>
      </details>
      {error && <p className="crm-error" role="alert">{error}</p>}
    </form>
  </Modal>
}
