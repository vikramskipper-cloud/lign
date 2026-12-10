import { PhoneField } from '@/ui/PhoneField'
import { defaultRegional, useStudioPreferences } from '@/features/organization/preferences'
import type { ReactNode } from 'react'
import { formatEnquiryListValue } from './enquiryPresentation'
import type { Enquiry } from './queries'

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="crm-field"><span>{label}</span>{children}</label>
}

export function EnquiryFields({ enquiry, disabled }: { enquiry?: Partial<Enquiry>; disabled?: boolean }) {
  const regional = useStudioPreferences(enquiry?.organization_id).data?.regional
  const currency = regional?.currency ?? defaultRegional.currency
  const budgetExample = `e.g. ${formatEnquiryListValue(40_000, currency)}–${formatEnquiryListValue(60_000, currency)}`
  return <>
    <Field label="Client name"><input name="name" required maxLength={120} defaultValue={enquiry?.name ?? ''} disabled={disabled} /></Field>
    <Field label="Company (optional)"><input name="company" maxLength={160} defaultValue={enquiry?.company ?? ''} disabled={disabled} /></Field>
    <div className="crm-field-pair">
      <Field label="Email"><input name="email" type="email" maxLength={254} defaultValue={enquiry?.email ?? ''} disabled={disabled} /></Field>
      <PhoneField label="Phone" fieldClassName="crm-field" name="phone" defaultValue={enquiry?.phone ?? ''}
        regional={regional} disabled={disabled} preserveExisting />
    </div>
    <Field label="Project location (optional)"><input name="location" maxLength={160}
      placeholder="e.g. Indiranagar, Bengaluru" defaultValue={enquiry?.intake_location ?? ''} disabled={disabled} /></Field>
    <Field label="Project requirements"><textarea name="requirements" rows={4} maxLength={5000} defaultValue={enquiry?.requirements ?? ''} disabled={disabled} /></Field>
    <div className="crm-field-pair">
      <Field label="Estimated budget"><input name="budget" maxLength={120} placeholder={budgetExample} defaultValue={enquiry?.budget ?? ''} disabled={disabled} /></Field>
      <Field label="Timeline"><input name="timeline" maxLength={200} placeholder="e.g. Open by September" defaultValue={enquiry?.timeline ?? ''} disabled={disabled} /></Field>
    </div>
  </>
}
