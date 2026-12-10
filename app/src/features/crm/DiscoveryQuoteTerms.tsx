import { discoveryFee, type DiscoveryTerms } from './discoveryQuote'

export function DiscoveryQuoteTerms({ terms }: { terms: DiscoveryTerms }) {
  const fields = [
    ['Work', terms.work],
    ['What you’ll receive', terms.deliverable],
    ['Discovery fee', discoveryFee(terms.fee, terms.currency)],
    ['Timing', terms.timing],
    ['After acceptance', terms.next_step],
  ]
  return <dl className="grid gap-3 text-sm">
    {fields.map(([label, value]) => <div key={label}>
      <dt className="font-semibold">{label}</dt>
      <dd className="whitespace-pre-wrap break-words">{value}</dd>
    </div>)}
  </dl>
}
