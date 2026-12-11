import { useId, useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, FileText } from 'lucide-react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { DialogClose, Modal, useConfirm } from '@/ui/dialog'
import { relative } from '@/lib/formatDate'
import { defaultRegional, useStudioPreferences } from '@/features/organization/preferences'
import { CrmSelect } from './controls'
import { useDiscoveryPresets, type DiscoveryPreset } from './discoveryPresets'
import { useCrmModule } from './module'
import { Field } from './EnquiryFields'
import { crmError, crmRpc, type Enquiry } from './queries'
import { isOpen } from './enquiryPresentation'
import { DiscoveryQuoteTerms } from './DiscoveryQuoteTerms'
import { discoveryFee, type DiscoveryQuote } from './discoveryQuote'

const statuses = {
  queued: 'Email queued',
  pending: 'Awaiting response',
  changes_requested: 'Changes requested',
  accepted: 'Accepted',
  withdrawn: 'Withdrawn',
  expired: 'Expired',
}

export function canPrepareDiscoveryQuote(quotes?: DiscoveryQuote[]) {
  return !quotes?.some((quote) => quote.status === 'accepted'
    || quote.status === 'queued' && quote.delivery === 'queued')
}

export function useDiscoveryQuoteList(enquiry: Enquiry) {
  return useQuery({
    queryKey: ['crm', 'discovery-quotes', enquiry.id],
    queryFn: () => crmRpc<DiscoveryQuote[]>('crm_discovery_quote_list', { p_enquiry: enquiry.id }),
    refetchInterval: (query) => query.state.data?.some((quote) => quote.status === 'queued' && quote.delivery === 'queued') ? 5000
      : query.state.data?.some((quote) => quote.status === 'pending') ? 15000 : false,
  })
}

export function DiscoveryQuotes({ enquiry, query, compose, setCompose, showRow }: {
  enquiry: Enquiry; query: ReturnType<typeof useDiscoveryQuoteList>; compose: boolean
  setCompose: (open: boolean) => void; showRow: boolean
}) {
  const cache = useQueryClient()
  const confirm = useConfirm()
  const [showQuote, setShowQuote] = useState(false)
  const [withdrawing, setWithdrawing] = useState(false)
  const [error, setError] = useState('')
  const latest = query.data?.[0]
  const pending = query.data?.find((quote) => quote.status === 'pending')
  const current = query.data?.find((quote) => quote.status === 'accepted')
    ?? (latest?.status === 'withdrawn' && pending ? pending : latest)
  const lastSent = query.data?.find((quote) => quote.activated_at)
  const [retrying, setRetrying] = useState(false)

  async function retryDelivery(quote: DiscoveryQuote) {
    setRetrying(true)
    setError('')
    try {
      await crmRpc('crm_retry_discovery_quote', { p_quote: quote.id })
      await cache.invalidateQueries({ queryKey: ['crm'] })
      toast.success('Quote email queued again')
    } catch (failure) {
      setError(crmError(failure, 'Could not retry delivery.'))
      void query.refetch()
    } finally {
      setRetrying(false)
    }
  }

  async function withdraw(quote: DiscoveryQuote) {
    if (!await confirm({
      title: 'Withdraw this quote?',
      description: 'The recipient’s link will stop accepting responses.',
      confirmLabel: 'Withdraw quote',
    })) return
    setError('')
    setWithdrawing(true)
    try {
      await crmRpc('crm_withdraw_discovery_quote', { p_quote: quote.id })
      await cache.invalidateQueries({ queryKey: ['crm'] })
    } catch (failure) {
      setError(crmError(failure, 'Could not withdraw the quote.'))
      void query.refetch()
    } finally {
      setWithdrawing(false)
    }
  }

  const enquiryOpen = !enquiry.junked_at && isOpen(enquiry.status)
  const canCompose = query.isSuccess && enquiryOpen && canPrepareDiscoveryQuote(query.data)
  const showAction = enquiry.status === 'contacted' || enquiry.status === 'scoping' || enquiry.status === 'proposal_sent'
  const currentLabel = current?.delivery === 'failed' && ['queued', 'pending'].includes(current.status) ? 'Delivery failed'
    : current?.status === 'pending' ? current.delivery === 'queued' ? 'Quote queued' : 'Quote sent'
    : current?.status === 'queued' ? 'Quote queued' : current ? 'Quote ' + statuses[current.status].toLowerCase() : ''
  return <>
    {showRow && (current || showAction) && <div className="crm-nd-quote">
      <span><FileText size={16} aria-hidden="true" />Discovery quote</span>
      {current ? <button type="button" className="auth-link" onClick={() => setShowQuote(true)}>
        {currentLabel} · {discoveryFee(current.fee, current.currency)} · {new Date(current.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
        <ArrowRight size={13} aria-hidden="true" />
      </button> : query.isError ? <button type="button" className="auth-link" onClick={() => void query.refetch()}>Retry</button>
        : canCompose ? <button type="button" className="auth-link" onClick={() => setCompose(true)}>Prepare quote <ArrowRight size={13} aria-hidden="true" /></button>
          : <span role="status" className="crm-muted">Loading…</span>}
    </div>}
    {showQuote && current && <Modal title="Discovery quote" subtitle={current.title} onClose={() => setShowQuote(false)} footer={<>
      <DialogClose type="button">Close</DialogClose>
      {latest?.id === current.id && current.delivery === 'failed' && ['queued', 'pending'].includes(current.status)
        && <button type="button" disabled={retrying || withdrawing} onClick={() => void retryDelivery(current)}>Retry delivery</button>}
      {['queued', 'pending'].includes(current.status) && <button type="button" disabled={withdrawing || retrying} onClick={() => void withdraw(current)}>Withdraw quote</button>}
      {canCompose && <button type="button" data-modal-primary disabled={withdrawing || retrying} onClick={() => { setShowQuote(false); setCompose(true) }}>Prepare revised quote</button>}
    </>}>
      <div className="crm-fields">
        <p>V{current.version} · {discoveryFee(current.fee, current.currency)} · {statuses[current.status]}</p>
        <p className="crm-muted">{current.recipient} · {current.delivery === 'queued' ? 'Email queued' : current.delivery === 'failed' ? 'Email delivery failed' : 'Email sent'}
          {current.responded_at && ' · Responded ' + relative(current.responded_at)}</p>
        {current.response && <p className="whitespace-pre-wrap break-words">{current.response}</p>}
        {pending && pending.id !== current.id && <p role="status">V{pending.version} remains open for the client to respond.
          {' '}<button type="button" className="auth-link" disabled={withdrawing || retrying}
            onClick={() => void withdraw(pending)}>Withdraw V{pending.version}</button>
        </p>}
        <DiscoveryQuoteTerms terms={current} />
        <details><summary>Quote history</summary><div className="mt-3 grid gap-3">
          {query.data?.map((quote) => <details key={quote.id}>
            <summary>V{quote.version} · {statuses[quote.status]}{quote.preset_name && ' · ' + quote.preset_name} · {new Date(quote.created_at).toLocaleDateString()}</summary>
            <div className="mt-2 grid gap-2">
              <p>{quote.recipient}</p><DiscoveryQuoteTerms terms={quote} />
              {quote.response && <p className="whitespace-pre-wrap break-words"><strong>Response</strong> {quote.response}</p>}
            </div>
          </details>)}
        </div></details>
        {error && <p className="crm-error" role="alert">{error}</p>}
      </div>
    </Modal>}
    {compose && <QuoteComposer enquiry={enquiry} previous={lastSent ?? latest} latest={latest} baseVersion={latest?.version ?? 0} hasOpenQuote={Boolean(pending)} onClose={() => setCompose(false)} />}
  </>
}

function QuoteComposer({ enquiry, previous, latest, baseVersion, hasOpenQuote, onClose }: {
  enquiry: Enquiry; previous?: DiscoveryQuote; latest?: DiscoveryQuote; baseVersion: number; hasOpenQuote: boolean; onClose: () => void
}) {
  const formId = useId()
  const cache = useQueryClient()
  const { data: studio } = useStudioPreferences(enquiry.organization_id)
  const [initial] = useState(() => ({
    recipient: previous?.recipient ?? enquiry.email ?? '',
    title: previous?.title ?? 'Discovery quote',
    work: previous?.work ?? '',
    deliverable: previous?.deliverable ?? '',
    fee: previous ? String(previous.fee) : '',
    timing: previous?.timing ?? '',
    next_step: previous?.next_step ?? '',
  }))
  const [draft, setDraft] = useState(initial)
  const confirm = useConfirm()
  const presets = useDiscoveryPresets(enquiry.organization_id)
  const module = useCrmModule(enquiry.organization_id)
  const [versionAtOpen] = useState(baseVersion)
  const [original] = useState(previous)
  const [latestAtOpen] = useState(latest)
  const [contactEmailAtOpen] = useState(enquiry.email)
  const [recipientConfirmed, setRecipientConfirmed] = useState(false)
  const [preset, setPreset] = useState<DiscoveryPreset>()
  const [source, setSource] = useState(original ? 'original' : 'blank')
  const [changedTerms, setChangedTerms] = useState(false)
  const [stalePreset, setStalePreset] = useState(false)
  const [keepPresetTerms, setKeepPresetTerms] = useState(false)
  const [complimentary, setComplimentary] = useState(Boolean(original && Number(original.fee) === 0))
  const [currencyOverride, setCurrencyOverride] = useState(previous?.currency)
  const request = useRef<{ signature: string; id: string }>()
  const [preview, setPreview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sending = useRef(false)
  const firstField = useRef<HTMLInputElement>(null)
  const defaultCurrency = presets.data?.default_currency ?? (presets.data ? '' : studio?.regional.currency ?? defaultRegional.currency)
  const currency = currencyOverride ?? defaultCurrency
  const supportedCurrencies = Object.keys(presets.data?.currencies ?? {})
  const currencies = [...new Set([...supportedCurrencies, ...(original?.currency ? [original.currency] : []), ...(currency ? [currency] : [])])]
  const terms = {
    recipient: draft.recipient.trim().toLowerCase(),
    title: draft.title.trim(),
    work: draft.work.trim(),
    deliverable: draft.deliverable.trim(),
    timing: draft.timing.trim(),
    next_step: draft.next_step.trim(),
    fee: complimentary ? '0' : draft.fee.trim(),
    currency,
  }
  const changed = source !== (original ? 'original' : 'blank') || changedTerms || draft.recipient !== initial.recipient
  const needsRecipientConfirmation = Boolean(latestAtOpen && (
    terms.recipient !== latestAtOpen.recipient || enquiry.email && enquiry.email.trim().toLowerCase() !== latestAtOpen.recipient
  ))
  const activePresets = presets.data?.presets ?? []
  const updatedPreset = activePresets.find((entry) => entry.id === preset?.id)
  const presetChanged = stalePreset || Boolean(preset && presets.isSuccess && (!updatedPreset || updatedPreset.version !== preset.version))
  const choices = [
    ...(original ? [{ value: 'original', label: 'Last quote · V' + original.version }] : []),
    ...(['template', 'service'] as const).flatMap((kind) => activePresets.filter((entry) => entry.kind === kind).map((entry) => ({
      value: entry.id, label: entry.name, group: kind === 'template' ? 'Quote templates' : 'Services',
      description: entry.deliverable, detail: discoveryFee(entry.fee, entry.currency),
    }))),
    { value: 'blank', label: 'Blank quote', group: 'Start fresh' },
  ]
  if (preset && !updatedPreset) choices.push({ value: preset.id, label: preset.name })

  function update(key: keyof typeof draft, value: string) {
    if (key === 'recipient') setRecipientConfirmed(false)
    else setChangedTerms(true)
    setDraft((current) => ({ ...current, [key]: value }))
  }

  async function startFrom(value: string, entry?: DiscoveryPreset) {
    if (value === source && entry?.version === preset?.version) return
    if ((changedTerms || source === 'original') && !await confirm({
      title: 'Replace quote terms?',
      description: 'This replaces the title, scope, fee and timing in this draft. The recipient stays the same.',
      confirmLabel: 'Replace terms',
    })) return
    setPreset(entry)
    setSource(value)
    setKeepPresetTerms(false)
    setStalePreset(false)
    setChangedTerms(false)
    setError('')
    setDraft((current) => ({
      recipient: current.recipient,
      title: entry?.title ?? entry?.name ?? (value === 'original' ? initial.title : 'Discovery quote'),
      work: entry?.work ?? (value === 'original' ? initial.work : ''),
      deliverable: entry?.deliverable ?? (value === 'original' ? initial.deliverable : ''),
      fee: entry ? String(entry.fee) : value === 'original' ? initial.fee : '',
      timing: entry?.timing ?? (value === 'original' ? initial.timing : ''),
      next_step: entry?.next_step ?? (value === 'original' ? initial.next_step : ''),
    }))
    setCurrencyOverride(entry?.currency ?? (value === 'original' ? original?.currency : undefined))
    setComplimentary(entry?.complimentary ?? Boolean(value === 'original' && original && Number(original.fee) === 0))
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending.current) return
    setError('')
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(terms.recipient)) {
      setError('Enter a valid recipient email.')
      return
    }
    if (!currency || !/^[0-9]{1,12}(\.[0-9]{1,2})?$/.test(terms.fee) || !complimentary && Number(terms.fee) <= 0
      || currency === 'JPY' && !Number.isInteger(Number(terms.fee))) {
      setError('Choose a currency and enter a valid fee, or mark the quote complimentary.')
      return
    }
    if ([terms.title, draft.work, draft.deliverable, draft.timing, draft.next_step].some((field) => !field.trim())) {
      setError('Fill in the title, work, deliverable, timing and next step.')
      return
    }
    if (needsRecipientConfirmation && !recipientConfirmed) {
      setError('Confirm the recipient for this revision.')
      return
    }
    if (preset && !keepPresetTerms) {
      sending.current = true
      setBusy(true)
      try {
        const refreshed = await presets.refetch()
        if (refreshed.isError) {
          setError('Could not check the preset. Try again.')
          return
        }
        if (presetChanged || refreshed.data?.presets.find((entry) => entry.id === preset.id)?.version !== preset.version) {
          setStalePreset(true)
          setPreview(false)
          return
        }
      } finally {
        sending.current = false
        setBusy(false)
      }
    }
    if (!preview) {
      setPreview(true)
      return
    }
    sending.current = true
    setBusy(true)
    try {
      const payload = {
        ...terms, complimentary, recipient_confirmed: recipientConfirmed, expected_contact_email: contactEmailAtOpen,
        ...(preset ? { preset_id: preset.id, preset_version: preset.version, preset_name: preset.name, keep_preset_terms: keepPresetTerms }
          : source === 'original' ? { source_quote_id: original?.id } : {}),
      }
      const signature = JSON.stringify(payload)
      if (request.current?.signature !== signature) request.current = { signature, id: crypto.randomUUID() }
      await crmRpc('crm_send_discovery_quote', {
        p_enquiry: enquiry.id, p_request: request.current.id, p_previous_version: versionAtOpen, p_data: payload,
      })
      toast.success('Discovery quote queued for email')
      onClose()
      void cache.invalidateQueries({ queryKey: ['crm'] })
    } catch (failure) {
      const details = (failure as { details?: string })?.details
      if (details === 'preset_changed') {
        setStalePreset(true)
        setPreview(false)
        void presets.refetch()
      } else if (details === 'quote_recipient') {
        setError('The enquiry email changed. Reopen the quote and confirm the recipient.')
        void cache.invalidateQueries({ queryKey: ['crm'] })
      } else {
        setError(crmError(failure, 'Could not queue this quote.'))
      }
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  return <Modal title={preview ? 'Preview discovery quote' : 'Discovery quote'} size="md" onClose={onClose}
    dirty={changed} dismissDisabled={busy} initialFocusRef={firstField} className="lign-warm crm-modal"
    footer={<>
      {preview ? <button type="button" disabled={busy} onClick={() => setPreview(false)}>Back to editing</button>
        : <DialogClose type="button" data-modal-cancel disabled={busy}>Cancel</DialogClose>}
      <button type="submit" form={formId} data-modal-primary disabled={busy}>{preview ? 'Send quote' : 'Preview quote'}</button>
    </>}>
    <form className="crm-fields" id={formId} onSubmit={submit}>
      {error && <p className="crm-error" role="alert">{error}</p>}
      {preview ? <>
        <p className="crm-muted">Email to {terms.recipient}</p>
        <h3 className="font-semibold">{terms.title}</h3>
        <DiscoveryQuoteTerms terms={terms} />
        {hasOpenQuote && <p>The previous version remains open until this email is sent.</p>}
      </> : <>
        <Field label="Start from"><CrmSelect label="Start from" value={source} options={choices}
          onChange={(value) => void startFrom(value, activePresets.find((entry) => entry.id === value))} /></Field>
        {presets.isError && <p role="alert">Could not load presets. <button type="button" className="auth-link"
          onClick={() => void presets.refetch()}>Retry</button></p>}
        {module.data?.canManage && !changed && <Link className="auth-link" to={'/settings/discovery-quotes?org=' + enquiry.organization_id}>Manage presets</Link>}
        {presetChanged && !keepPresetTerms && <div role="alert" className="grid gap-2">
          <p>This preset was updated or archived. Review the latest preset or keep your draft terms.</p>
          <div className="flex flex-wrap gap-3">
            {updatedPreset && <button type="button" className="auth-link" onClick={() => void startFrom(updatedPreset.id, updatedPreset)}>Use latest preset</button>}
            <button type="button" className="auth-link" onClick={() => { setStalePreset(false); setKeepPresetTerms(true) }}>Keep these terms</button>
          </div>
        </div>}
        <Field label="Recipient email"><input ref={firstField} type="email" value={draft.recipient} onChange={(event) => update('recipient', event.target.value)} maxLength={254} required /></Field>
        {needsRecipientConfirmation && <label className="flex items-center gap-2">
          <input type="checkbox" checked={recipientConfirmed} onChange={(event) => setRecipientConfirmed(event.target.checked)} />
          Send this revision to {terms.recipient || 'this address'}
        </label>}
        <Field label="Quote title"><input value={draft.title} onChange={(event) => update('title', event.target.value)} maxLength={160} required /></Field>
        <Field label="Work"><textarea aria-label="Work" rows={2} value={draft.work} onChange={(event) => update('work', event.target.value)} maxLength={2000} required /></Field>
        <Field label="What the client receives"><textarea aria-label="What the client receives" rows={2} value={draft.deliverable} onChange={(event) => update('deliverable', event.target.value)} maxLength={2000} required /></Field>
        <div className="crm-field-pair">
          <Field label="Discovery fee"><input inputMode="decimal" value={complimentary ? '0' : draft.fee}
            onChange={(event) => update('fee', event.target.value)} maxLength={15} required={!complimentary} disabled={complimentary} /></Field>
          <Field label="Currency"><CrmSelect label="Currency" value={currency} options={currencies.map((code) => ({ value: code, label: code }))}
            onChange={(code) => { setChangedTerms(true); setCurrencyOverride(code) }} /></Field>
        </div>
        <label className="flex items-center gap-2"><input type="checkbox" checked={complimentary}
          onChange={(event) => { setChangedTerms(true); setComplimentary(event.target.checked) }} /> Complimentary quote</label>
        <Field label="Timing"><input value={draft.timing} onChange={(event) => update('timing', event.target.value)} maxLength={200} required /></Field>
        <Field label="What happens after acceptance"><textarea aria-label="What happens after acceptance" rows={2} value={draft.next_step} onChange={(event) => update('next_step', event.target.value)} maxLength={500} required /></Field>
      </>}
    </form>
  </Modal>
}
