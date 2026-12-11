import { useId, useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, FileText } from 'lucide-react'
import { toast } from 'sonner'
import { DialogClose, Modal, useConfirm } from '@/ui/dialog'
import { relative } from '@/lib/formatDate'
import { defaultRegional, useStudioPreferences } from '@/features/organization/preferences'
import { Field } from './EnquiryFields'
import { crmError, crmRpc, type Enquiry } from './queries'
import { isOpen } from './enquiryPresentation'
import { DiscoveryQuoteTerms } from './DiscoveryQuoteTerms'
import { discoveryFee, type DiscoveryQuote } from './discoveryQuote'

const statuses = {
  pending: 'Awaiting response',
  changes_requested: 'Changes requested',
  accepted: 'Accepted',
  withdrawn: 'Withdrawn',
  expired: 'Expired',
}

export function useDiscoveryQuoteList(enquiry: Enquiry) {
  return useQuery({
    queryKey: ['crm', 'discovery-quotes', enquiry.id],
    queryFn: () => crmRpc<DiscoveryQuote[]>('crm_discovery_quote_list', { p_enquiry: enquiry.id }),
    refetchInterval: (query) => query.state.data?.[0]?.status === 'pending' ? 15000 : false,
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

  const enquiryOpen = isOpen(enquiry.status)
  const canCompose = query.isSuccess && enquiryOpen && latest?.status !== 'accepted'
  const showAction = enquiry.status === 'contacted' || enquiry.status === 'scoping' || enquiry.status === 'proposal_sent'
  const latestLabel = latest?.status === 'pending' ? (latest.delivery === 'queued' ? 'Quote queued' : latest.delivery === 'failed' ? 'Delivery failed' : 'Quote sent')
    : latest ? 'Quote ' + statuses[latest.status].toLowerCase() : ''
  return <>
    {showRow && (latest || showAction) && <div className="crm-nd-quote">
      <span><FileText size={16} aria-hidden="true" />Discovery quote</span>
      {latest ? <button type="button" className="auth-link" onClick={() => setShowQuote(true)}>
        {latestLabel} · {discoveryFee(latest.fee, latest.currency)} · {new Date(latest.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
        <ArrowRight size={13} aria-hidden="true" />
      </button> : query.isError ? <button type="button" className="auth-link" onClick={() => void query.refetch()}>Retry</button>
        : canCompose ? <button type="button" className="auth-link" onClick={() => setCompose(true)}>Prepare quote <ArrowRight size={13} aria-hidden="true" /></button>
          : <span role="status" className="crm-muted">Loading…</span>}
    </div>}
    {showQuote && latest && <Modal title="Discovery quote" subtitle={latest.title} onClose={() => setShowQuote(false)} footer={<>
      <DialogClose type="button">Close</DialogClose>
      {latest.status === 'pending' && <button type="button" disabled={withdrawing} onClick={() => void withdraw(latest)}>Withdraw quote</button>}
      {canCompose && <button type="button" data-modal-primary disabled={withdrawing} onClick={() => { setShowQuote(false); setCompose(true) }}>Prepare revised quote</button>}
    </>}>
      <div className="crm-fields">
        <p>V{latest.version} · {discoveryFee(latest.fee, latest.currency)} · {statuses[latest.status]}</p>
        <p className="crm-muted">{latest.recipient} · {latest.delivery === 'queued' ? 'Email queued' : latest.delivery === 'failed' ? 'Email delivery failed' : 'Email sent'}
          {latest.responded_at && ' · Responded ' + relative(latest.responded_at)}</p>
        {latest.response && <p className="whitespace-pre-wrap break-words">{latest.response}</p>}
        <details><summary>Quote history</summary><div className="mt-3 grid gap-3">
          {query.data?.map((quote) => <details key={quote.id}>
            <summary>V{quote.version} · {statuses[quote.status]} · {new Date(quote.created_at).toLocaleDateString()}</summary>
            <div className="mt-2 grid gap-2">
              <p>{quote.recipient}</p><DiscoveryQuoteTerms terms={quote} />
              {quote.response && <p className="whitespace-pre-wrap break-words"><strong>Response</strong> {quote.response}</p>}
            </div>
          </details>)}
        </div></details>
        {error && <p className="crm-error" role="alert">{error}</p>}
      </div>
    </Modal>}
    {compose && canCompose && <QuoteComposer enquiry={enquiry} previous={latest} onClose={() => setCompose(false)} />}
  </>
}

function QuoteComposer({ enquiry, previous, onClose }: { enquiry: Enquiry; previous?: DiscoveryQuote; onClose: () => void }) {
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
  const [baseVersion] = useState(previous?.version ?? 0)
  const [currencyOverride, setCurrencyOverride] = useState(previous?.currency)
  const [request] = useState(() => crypto.randomUUID())
  const [preview, setPreview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sending = useRef(false)
  const firstField = useRef<HTMLInputElement>(null)
  const defaultCurrency = previous?.currency ?? enquiry.currency ?? studio?.regional.currency ?? defaultRegional.currency
  const currency = currencyOverride ?? defaultCurrency
  const terms = { ...draft, currency, title: draft.title.trim(), recipient: draft.recipient.trim() }
  const changed = currencyOverride !== undefined && currencyOverride !== defaultCurrency
    || (Object.keys(initial) as (keyof typeof initial)[]).some((key) => draft[key] !== initial[key])

  function update(key: keyof typeof draft, value: string) {
    setDraft((current) => ({ ...current, [key]: value }))
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending.current) return
    setError('')
    if (!/^[0-9]{1,12}(\.[0-9]{1,2})?$/.test(draft.fee) || !/^[A-Z]{3}$/.test(currency)) {
      setError('Enter a fee with up to two decimal places and a three-letter currency code.')
      return
    }
    if ([terms.title, draft.work, draft.deliverable, draft.timing, draft.next_step].some((field) => !field.trim())) {
      setError('Fill in the title, work, deliverable, timing and next step.')
      return
    }
    if (!preview) {
      setPreview(true)
      return
    }
    sending.current = true
    setBusy(true)
    try {
      await crmRpc('crm_send_discovery_quote', {
        p_enquiry: enquiry.id, p_request: request, p_previous_version: baseVersion, p_data: terms,
      })
      toast.success('Discovery quote queued for email')
      onClose()
      void cache.invalidateQueries({ queryKey: ['crm'] })
    } catch (failure) {
      setError(crmError(failure, 'Could not queue this quote.'))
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
        {previous?.status === 'pending' && <p>Sending this version will withdraw the previous quote.</p>}
      </> : <>
        <Field label="Recipient email"><input ref={firstField} type="email" value={draft.recipient} onChange={(event) => update('recipient', event.target.value)} maxLength={254} required /></Field>
        <Field label="Quote title"><input value={draft.title} onChange={(event) => update('title', event.target.value)} maxLength={160} required /></Field>
        <Field label="Work"><textarea rows={2} value={draft.work} onChange={(event) => update('work', event.target.value)} maxLength={2000} required /></Field>
        <Field label="What the client receives"><textarea rows={2} value={draft.deliverable} onChange={(event) => update('deliverable', event.target.value)} maxLength={2000} required /></Field>
        <div className="crm-field-pair">
          <Field label="Discovery fee"><input inputMode="decimal" value={draft.fee} onChange={(event) => update('fee', event.target.value)} maxLength={15} required /></Field>
          <Field label="Currency code"><input placeholder={defaultCurrency} value={currency} onChange={(event) => setCurrencyOverride(event.target.value.toUpperCase())} maxLength={3} required /></Field>
        </div>
        <Field label="Timing"><input value={draft.timing} onChange={(event) => update('timing', event.target.value)} maxLength={200} required /></Field>
        <Field label="What happens after acceptance"><textarea rows={2} value={draft.next_step} onChange={(event) => update('next_step', event.target.value)} maxLength={500} required /></Field>
      </>}
    </form>
  </Modal>
}
