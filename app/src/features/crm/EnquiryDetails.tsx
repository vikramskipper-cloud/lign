import { useDeferredValue, useEffect, useRef, useState, type ReactNode } from 'react'
import { Pencil } from 'lucide-react'
import { Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { defaultRegional, useStudioPreferences } from '@/features/organization/preferences'
import { currencyChoices } from '@/features/organization/regionalChoices'
import { PhoneField } from '@/ui/PhoneField'
import type { SelectOption } from '@/ui/select'
import type { WorkspaceRow } from '@/shell/queries'
import { Avatar, CrmSelect } from './controls'
import { References } from './CrmEditor'
import { displayContactPhone } from './contactPhone'
import { enquirySourceLabels, enquirySources } from './enquiryFormQueries'
import { sourceIcons } from './EnquiryBoard'
import { formatEnquiryListValue } from './enquiryPresentation'
import { crmRpc, emptyCrmFilters, useCrmList, type Client, type Enquiry } from './queries'

export type SaveEnquiry = (changes: Record<string, unknown>, workspace?: string | null) => Promise<boolean>

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="crm-nd-row"><span className="crm-nd-row-label">{label}</span><div>{children}</div></div>
}

function EditValue({ label, children, edit, disabled, heading }: {
  label: string; children: ReactNode; edit: () => void; disabled?: boolean; heading?: boolean
}) {
  return <button type="button" aria-label={heading ? undefined : 'Edit ' + label.toLowerCase()} className="crm-nd-read" onClick={edit} disabled={disabled}>
    <span>{children || '—'}</span><Pencil size={14} aria-hidden="true" />
  </button>
}

export function InlineText({ label, value, save, disabled, type = 'text', max, multiline, required, renderValue, link, heading }: {
  label: string; value: string; save: (value: string) => Promise<boolean>; disabled?: boolean; type?: string
  max?: number; multiline?: boolean; required?: boolean; renderValue?: ReactNode; link?: string; heading?: boolean
}) {
  const [draft, setDraft] = useState<string>()
  const running = useRef(false)
  const field = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null)
  async function commit() {
    if (draft === undefined || running.current || !field.current?.reportValidity()) return
    const next = draft.trim()
    if (required && !next) return
    running.current = true
    if (next === value || await save(next)) setDraft(undefined)
    running.current = false
  }
  const props = {
    'aria-label': label, autoFocus: true, value: draft ?? '', maxLength: max, required, readOnly: disabled,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft(event.target.value),
    onBlur: () => void commit(),
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setDraft(undefined) }
      if (event.key === 'Enter' && (!multiline || !event.shiftKey)) { event.preventDefault(); void commit() }
    },
  }
  if (draft !== undefined) return multiline
    ? <textarea {...props} ref={(element) => { field.current = element }} rows={3} />
    : <input {...props} ref={(element) => { field.current = element }} type={type} />
  if (link && value) return <div className="crm-nd-link-value">
    <a className="auth-link" href={link}>{renderValue || value}</a>
    <button type="button" className="crm-icon-button" aria-label={'Edit ' + label.toLowerCase()} disabled={disabled}
      onClick={() => setDraft(value)}><Pencil size={14} aria-hidden="true" /></button>
  </div>
  return <EditValue label={label} disabled={disabled} heading={heading} edit={() => setDraft(value)}>{renderValue ?? value}</EditValue>
}

function InlineSelect({ label, value, options, display, save, disabled }: {
  label: string; value: string; options: SelectOption[]; display?: ReactNode
  save: (value: string) => Promise<boolean>; disabled?: boolean
}) {
  const [editing, setEditing] = useState(false)
  return editing ? <CrmSelect label={label} value={value} options={options} initiallyOpen showSelectedIcon disabled={disabled}
    onOpenChange={(next) => { if (!next) setEditing(false) }} onChange={(next) => { if (next !== value) void save(next) }} />
    : <EditValue label={label} disabled={disabled} edit={() => setEditing(true)}>
      {display ?? options.find((option) => option.value === value)?.label ?? value}
    </EditValue>
}

function saveOnLeave(event: React.FocusEvent<HTMLFormElement>) {
  const { relatedTarget, currentTarget } = event
  if (relatedTarget instanceof HTMLElement && !currentTarget.contains(relatedTarget) && !relatedTarget.closest('.select-popup')) {
    currentTarget.requestSubmit()
  }
}

function PhoneEditor({ enquiry, save, busy }: { enquiry: Enquiry; save: SaveEnquiry; busy: boolean }) {
  const regional = useStudioPreferences(enquiry.organization_id).data?.regional
  const [editing, setEditing] = useState(false)
  const focus = useRef<HTMLInputElement>(null)
  if (!editing) return <div className="crm-nd-link-value">
    {enquiry.phone ? <a className="auth-link" href={'tel:' + enquiry.phone}>{displayContactPhone(enquiry.phone)}</a> : <span>—</span>}
    <button type="button" className="crm-icon-button" aria-label="Edit phone" disabled={busy} onClick={() => setEditing(true)}><Pencil size={14} /></button>
  </div>
  return <form className="crm-nd-inline-form" onBlur={saveOnLeave} onKeyDown={(event) => {
    if (event.key === 'Escape' && !event.defaultPrevented) { event.stopPropagation(); setEditing(false) }
  }} onSubmit={async (event) => {
    event.preventDefault()
    const phone = new FormData(event.currentTarget).get('phone')
    if ((phone || '') === (enquiry.phone || '') || await save({ phone })) setEditing(false)
  }}>
    <PhoneField label="Phone" name="phone" inputRef={focus} autoFocus regional={regional}
      defaultValue={enquiry.phone ?? ''} disabled={busy} preserveExisting />
    <button type="submit" className="auth-link" disabled={busy}>Save phone</button>
    <button type="button" className="auth-link" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
  </form>
}

function EstimateEditor({ enquiry, save, busy }: { enquiry: Enquiry; save: SaveEnquiry; busy: boolean }) {
  const regional = useStudioPreferences(enquiry.organization_id).data?.regional
  const currentCurrency = enquiry.currency ?? regional?.currency ?? defaultRegional.currency
  const [draft, setDraft] = useState<{ amount: string; currency: string }>()
  const form = useRef<HTMLFormElement>(null)
  const row = useRef<HTMLDivElement>(null)
  const saving = useRef(false)
  const editing = draft !== undefined

  useEffect(() => {
    if (!editing) return
    function saveOutside(event: PointerEvent) {
      const target = event.target
      if (target instanceof Element && !form.current?.contains(target) && !target.closest('.select-popup')) {
        form.current?.requestSubmit()
      }
    }
    document.addEventListener('pointerdown', saveOutside, true)
    return () => document.removeEventListener('pointerdown', saveOutside, true)
  }, [editing])

  function closeEditor(restoreFocus: boolean) {
    setDraft(undefined)
    if (restoreFocus) window.requestAnimationFrame(() => row.current?.querySelector('button')?.focus({ preventScroll: true }))
  }

  async function commit(restoreFocus: boolean) {
    if (!draft || busy || saving.current || !form.current?.reportValidity()) return
    if (draft.amount === (enquiry.estimated_value?.toString() ?? '') && draft.currency === currentCurrency) {
      closeEditor(restoreFocus)
      return
    }
    saving.current = true
    try {
      if (await save({ estimated_value: draft.amount, currency: draft.currency })) closeEditor(restoreFocus)
    } finally {
      saving.current = false
    }
  }

  const currency = draft?.currency ?? currentCurrency
  const symbol = new Intl.NumberFormat(undefined, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
    .formatToParts(0).find(({ type }) => type === 'currency')?.value ?? currency

  return <div ref={row}>
    {!draft ? <EditValue label="Internal opportunity estimate" disabled={busy} edit={() => setDraft({
      amount: enquiry.estimated_value?.toString() ?? '', currency: currentCurrency,
    })}>{formatEnquiryListValue(enquiry.estimated_value, currentCurrency)}</EditValue>
      : <form ref={form} className="crm-nd-inline-form" data-enquiry-estimate-editor
        onBlur={(event) => {
          if (event.relatedTarget instanceof HTMLElement && !event.currentTarget.contains(event.relatedTarget)
            && !event.relatedTarget.closest('.select-popup')) void commit(false)
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || busy || saving.current) return
          event.preventDefault()
          event.stopPropagation()
          closeEditor(true)
        }}
        onSubmit={(event) => {
          event.preventDefault()
          void commit(Boolean(event.nativeEvent instanceof SubmitEvent && event.nativeEvent.submitter))
        }}>
        <div className="crm-nd-amount">
          <CrmSelect label="Currency" value={draft.currency} options={currencyChoices(draft.currency)} triggerLabel={symbol}
            onChange={(next) => setDraft({ ...draft, currency: next })} disabled={busy} />
          <input aria-label="Internal opportunity estimate" autoFocus inputMode="decimal" placeholder="0" maxLength={19}
            pattern="[0-9]+([.][0-9]{1,2})?" value={draft.amount} readOnly={busy}
            onChange={(event) => setDraft({ ...draft, amount: event.target.value })} />
        </div>
        <button type="submit" className="auth-link" disabled={busy}>Save opportunity estimate</button>
        <button type="button" className="auth-link" disabled={busy} onClick={() => closeEditor(true)}>Cancel</button>
      </form>}
  </div>
}

export function EnquiryDetails({ enquiry, clientName, workspaces, projectTypes, discipline, assignees, assignedUser, allowUnassigned, canManageFiles, save, busy, createClient }: {
  enquiry: Enquiry; clientName?: string; workspaces: WorkspaceRow[]; projectTypes: SelectOption[]; discipline?: string | null
  assignees: { id: string; name: string }[]; assignedUser: string; allowUnassigned: boolean; canManageFiles: boolean
  save: SaveEnquiry; busy: boolean; createClient: () => void
}) {
  const [linking, setLinking] = useState(false)
  const [clientSearch, setClientSearch] = useState('')
  const clients = useCrmList(enquiry.organization_id, 'clients', {
    ...emptyCrmFilters, search: useDeferredValue(clientSearch.trim()), enabled: linking && !enquiry.client_id,
  })
  const email = enquiry.email?.trim().toLowerCase()
  const suggestedClient = useQuery({
    queryKey: ['crm', enquiry.organization_id, 'enquiry-client-suggestion', enquiry.id, email],
    enabled: linking && !enquiry.client_id && Boolean(email),
    queryFn: () => crmRpc<{ clientId: string | null; clientName: string | null } | null>('crm_client_duplicate', {
      p_org: enquiry.organization_id, p_name: null, p_email: email,
    }),
  }).data
  const matchingOptions = !clientSearch.trim() && suggestedClient?.clientId && suggestedClient.clientName ? [{
    value: suggestedClient.clientId, label: suggestedClient.clientName, description: 'Email matches', group: 'Suggested',
  }] : []
  const clientOptions: SelectOption[] = [
    ...matchingOptions,
    ...((clients.data?.rows ?? []) as Client[])
      .filter((client) => !matchingOptions.some(({ value }) => value === client.id))
      .map((client) => ({
        value: client.id, label: client.name, description: client.email ?? undefined,
        group: matchingOptions.length ? 'Clients' : undefined,
      })),
    { value: 'create', label: 'Create client', group: 'Actions' },
  ]
  const assignedName = assignees.find(({ id }) => id === assignedUser)?.name ?? enquiry.assignee_name
  const SourceIcon = sourceIcons[enquiry.source as keyof typeof sourceIcons]
  return <div className="crm-nd-details">
    <section aria-label="Contact">
      <h3>Contact</h3>
      <Row label="Name"><InlineText label="Name" value={enquiry.name} save={(name) => save({ name })} max={120} required disabled={busy} /></Row>
      <Row label="Company"><InlineText label="Company" value={enquiry.company ?? ''} save={(company) => save({ company })} max={160} disabled={busy} /></Row>
      <Row label="Email"><InlineText label="Email" type="email" value={enquiry.email ?? ''} link={'mailto:' + enquiry.email}
        save={(email) => save({ email })} max={254} disabled={busy} /></Row>
      <Row label="Phone"><PhoneEditor enquiry={enquiry} save={save} busy={busy} /></Row>
      <Row label="Client">{enquiry.client_id ? <Link className="crm-nd-client auth-link"
        to={'/crm/clients/' + enquiry.client_id + '?org=' + enquiry.organization_id}>Client{clientName ? ': ' + clientName : ''} →</Link>
        : !enquiry.converted_at ? <CrmSelect label="Link to client" value="" searchable openAtTop open={linking}
          onOpenChange={setLinking} onSearchChange={setClientSearch}
          triggerLabel={linking ? 'Choose an existing client' : 'Link to client'}
          searchLabel="Search existing clients" options={clientOptions} disabled={busy}
          onChange={(client_id) => {
            if (client_id === 'create') createClient()
            else void save({ client_id })
          }} /> : '—'}</Row>
    </section>
    <section aria-label="Project">
      <h3>Project</h3>
      <Row label="Project type"><InlineSelect label="Project type" value={enquiry.project_type ?? ''} display={discipline ?? '—'}
        options={[{ value: '', label: 'None' }, ...projectTypes]} save={(project_type) => save({ project_type })} disabled={busy} /></Row>
      <Row label="What they need"><InlineText label="What they need" value={enquiry.requirements} save={(requirements) => save({ requirements })}
        max={5000} multiline disabled={busy} /></Row>
      <Row label="Project location"><InlineText label="Project location" value={enquiry.intake_location ?? ''} save={(location) => save({ location })}
        max={160} disabled={busy} /></Row>
      <Row label="Timeline"><InlineText label="Timeline" value={enquiry.timeline ?? ''} save={(timeline) => save({ timeline })} max={200} disabled={busy} /></Row>
      <Row label="Internal opportunity estimate"><EstimateEditor enquiry={enquiry} save={save} busy={busy} /></Row>
      {enquiry.budget && <Row label="Client-stated budget"><InlineText label="Client-stated budget" value={enquiry.budget} save={(budget) => save({ budget })} max={120} disabled={busy} /></Row>}
      {enquiry.workspace_id && <References enquiry={enquiry} admin={canManageFiles} />}
    </section>
    <section aria-label="Enquiry">
      <h3>Enquiry</h3>
      <Row label="Source"><InlineSelect label="Source" value={enquiry.source} disabled={busy || enquiry.intake_channel === 'form'}
        display={<span className="crm-nd-icon-label">{SourceIcon && <SourceIcon size={14} />}{enquirySourceLabels[enquiry.source]}</span>}
        options={[{ value: 'form', label: 'Website form' }, { value: 'manual', label: 'Manual' },
          ...enquirySources.map(([value, label]) => { const Icon = sourceIcons[value]; return { value, label, icon: <Icon size={14} /> } })]}
        save={(source) => save({ source })} /></Row>
      <Row label="Workspace"><InlineSelect label="Workspace" value={enquiry.workspace_id ?? ''} disabled={busy || Boolean(enquiry.converted_at)}
        options={[{ value: '', label: 'Decide later' }, ...workspaces.map(({ id, name }) => ({ value: id, label: name }))]}
        save={(id) => save({ assigned_user_id: assignedUser || null }, id || null)} /></Row>
      <Row label="Assignee"><InlineSelect label="Assignee" value={assignedUser} disabled={busy || !allowUnassigned}
        display={assignedName ? <span className="crm-nd-icon-label"><Avatar name={assignedName} />{assignedName}</span> : undefined}
        options={[...(allowUnassigned ? [{ value: '', label: 'Unassigned' }] : []), ...assignees.map(({ id, name }) => ({ value: id, label: name, icon: <Avatar name={name} /> }))]}
        save={(assigned_user_id) => save({ assigned_user_id: assigned_user_id || null })} /></Row>
    </section>
  </div>
}
