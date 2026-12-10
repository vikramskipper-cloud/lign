import { useId } from 'react'
import { formatEnquiryEstimate } from '@/features/crm/enquiryPresentation'
import { panel, type ProposalDocument } from './queries'

type Fee = NonNullable<ProposalDocument['studioFee']>

export function ProposalStudioFee({ fee, editable, disabled, onChange }: {
  fee?: Fee
  editable: boolean
  disabled: boolean
  onChange: (fee?: Fee) => void
}) {
  const id = useId()
  if (!editable && !fee) return null

  function update(patch: Partial<Fee>) {
    const value = { amount: '', currency: '', ...fee, ...patch }
    onChange(value.amount !== '' || value.currency || value.milestones ? value : undefined)
  }

  return <section className={panel}>
    <h2 className="font-semibold">Studio fee</h2>
    {editable ? <>
      <p className="text-sm text-[var(--muted)]">Optional. This is the studio’s fee for the proposed work. Enter the estimated project budget in Proposal overview.</p>
      <div className="grid grid-cols-2 gap-3">
        <label htmlFor={id + '-amount'} className="text-sm">Fee amount
          <input id={id + '-amount'} inputMode="decimal" maxLength={15} autoComplete="off"
            className="auth-field mt-1 w-full" value={fee?.amount ?? ''} disabled={disabled}
            onChange={(event) => update({ amount: event.target.value.trim() })} />
        </label>
        <label htmlFor={id + '-currency'} className="text-sm">Currency code
          <input id={id + '-currency'} maxLength={3} placeholder="e.g. INR" autoComplete="off"
            className="auth-field mt-1 w-full" value={fee?.currency ?? ''} disabled={disabled}
            onChange={(event) => update({ currency: event.target.value.toUpperCase().trim() })} />
        </label>
      </div>
      <label htmlFor={id + '-milestones'} className="block text-sm">Payment milestones
        <textarea id={id + '-milestones'} maxLength={2000} rows={3}
          className="auth-field mt-1 w-full" value={fee?.milestones ?? ''} disabled={disabled}
          onChange={(event) => update({ milestones: event.target.value })} />
      </label>
    </> : fee && <>
      <p>{formatEnquiryEstimate(Number(fee.amount), fee.currency)}</p>
      {fee.milestones && <div>
        <h3 className="text-sm font-medium">Payment milestones</h3>
        <p className="whitespace-pre-wrap break-words text-sm">{fee.milestones}</p>
      </div>}
    </>}
  </section>
}
