import type { ReactNode } from 'react'

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="crm-field"><span>{label}</span>{children}</label>
}
