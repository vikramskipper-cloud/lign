import { Fragment, type ReactNode } from 'react'

export function PageSummary({ parts }: { parts: ReactNode[] }) {
  const visible = parts.filter((part) => part != null && part !== false)
  if (!visible.length) return null
  return <p className="page-summary">
    {visible.map((part, index) => <Fragment key={index}>
      {index > 0 && <span aria-hidden="true">·</span>}
      <span>{part}</span>
    </Fragment>)}
  </p>
}
