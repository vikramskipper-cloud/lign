import { useRef, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useLocation } from 'react-router'
import { crmRpc } from './queries'
import { DiscoveryQuoteTerms } from './DiscoveryQuoteTerms'
import type { DiscoveryDecision, DiscoveryTerms } from './discoveryQuote'
import '@/features/organization/navigation.css'
import './crm.css'

interface PublicQuote extends DiscoveryTerms {
  version: number
  studio: string
  status: 'pending' | DiscoveryDecision
}

export function Component() {
  const { hash } = useLocation()
  const token = new URLSearchParams(hash.slice(1)).get('quote') ?? ''
  const valid = /^[a-f0-9]{64}$/.test(token)
  const query = useQuery({
    queryKey: ['public-discovery-quote', token],
    enabled: valid,
    queryFn: () => crmRpc<PublicQuote | { status: 'queued' } | null>('crm_public_discovery_quote', { p_token: token }),
    retry: false,
    refetchInterval: (query) => query.state.data?.status === 'queued' ? 3000 : false,
  })

  return <main className="lign-warm crm-public">
    <div className="management-card crm-public-panel">
      {!valid || query.isSuccess && !query.data ? <Unavailable />
        : query.isError ? <><h1>Discovery quote</h1><p role="alert">Could not load this quote. <button className="auth-link" onClick={() => void query.refetch()}>Retry</button></p></>
         : query.data?.status === 'queued' ? <><h1>Discovery quote</h1><p role="status">Your quote is being prepared.</p></>
        : query.data ? <QuoteResponse key={token} quote={query.data} token={token} />
        : <p role="status">Loading discovery quote…</p>}
    </div>
  </main>
}

function Unavailable() {
  return <><h1>Discovery quote</h1><p role="status">This quote link is unavailable. Contact the studio for a current link.</p></>
}

function QuoteResponse({ quote, token }: { quote: PublicQuote; token: string }) {
  const [result, setResult] = useState<DiscoveryDecision | 'unavailable'>()
  const [confirm, setConfirm] = useState(false)
  const [changing, setChanging] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const flight = useRef(false)
  const status = result ?? quote.status

  async function respond(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (flight.current || (changing ? !note.trim() : !confirm)) return
    flight.current = true
    setBusy(true)
    setError('')
    try {
      const response = await crmRpc<DiscoveryDecision | null>('crm_respond_discovery_quote', {
        p_token: token, p_decision: changing ? 'changes_requested' : 'accepted', p_note: changing ? note : '',
      })
      setResult(response ?? 'unavailable')
    } catch {
      setError('Could not record your response. Please try again.')
    } finally {
      setBusy(false)
      flight.current = false
    }
  }

  if (status === 'unavailable') return <Unavailable />
  return <div className="grid gap-4">
    <div>
      <p className="crm-muted">{quote.studio} · Discovery quote V{quote.version}</p>
      <h1>{quote.title}</h1>
    </div>
    <DiscoveryQuoteTerms terms={quote} />
    {status === 'accepted' && <p role="status">You accepted this discovery quote. The studio can now begin the work above.</p>}
    {status === 'changes_requested' && <p role="status">Your changes were submitted to the studio.</p>}
    {status === 'pending' && <form className="crm-fields" onSubmit={respond}>
      {error && <p className="crm-error" role="alert">{error}</p>}
      {changing ? <>
        <label className="crm-field">What would you like to change?
          <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} rows={3} required disabled={busy} />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className="management-button management-primary" disabled={busy || !note.trim()}>Send changes</button>
          <button type="button" className="management-button" disabled={busy} onClick={() => setChanging(false)}>Back</button>
        </div>
      </> : <>
        <label className="flex items-start gap-2 text-sm">
          <input className="mt-1 accent-[var(--violet)]" type="checkbox" checked={confirm} onChange={(event) => setConfirm(event.target.checked)} disabled={busy} />
          I accept the discovery work and fee listed above.
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className="management-button management-primary" disabled={busy || !confirm}>Accept quote</button>
          <button type="button" className="management-button" onClick={() => setChanging(true)} disabled={busy}>Request changes</button>
        </div>
      </>}
    </form>}
  </div>
}
