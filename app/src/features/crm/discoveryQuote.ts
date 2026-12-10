export interface DiscoveryTerms {
  title: string
  work: string
  deliverable: string
  fee: number | string
  currency: string
  timing: string
  next_step: string
}

export type DiscoveryDecision = 'accepted' | 'changes_requested'

export interface DiscoveryQuote extends DiscoveryTerms {
  id: string
  version: number
  recipient: string
  status: 'pending' | 'expired' | 'withdrawn' | DiscoveryDecision
  delivery: 'queued' | 'sent' | 'failed'
  created_at: string
  responded_at: string | null
  response: string | null
}

export function discoveryFee(amount: number | string, currency: string) {
  return new Intl.NumberFormat(undefined, {
    style: 'currency', currency, currencyDisplay: 'code', minimumFractionDigits: 0, maximumFractionDigits: 2,
  }).format(Number(amount))
}
