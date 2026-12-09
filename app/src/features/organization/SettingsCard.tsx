import { useId, type ReactNode, type FormEvent } from 'react'
import { useBeforeUnload, useBlocker } from 'react-router'
import { Button } from '@/features/planning/PlanningButton'
import { useNavigationConfirm } from '@/ui/use-navigation-confirm'

export function useSettingsGuard(dirty: boolean, prompt?: { title: string; confirmLabel: string; cancelLabel: string }) {
  useNavigationConfirm(useBlocker(dirty), 'Your unsaved settings changes will be lost.',
    prompt?.title ?? 'Discard changes?', prompt?.confirmLabel ?? 'Discard changes', prompt?.cancelLabel)
  useBeforeUnload((event) => {
    if (!dirty) return
    event.preventDefault()
    event.returnValue = ''
  })
}

export function SettingsCard({ title, description, children, dirty, busy, cancel, save, danger }: {
  title: string
  description: string
  children: ReactNode
  dirty?: boolean
  busy?: boolean
  cancel?: () => void
  save?: () => void
  danger?: boolean
}) {
  const titleId = useId()
  const contents = <>
    <div className="studio-settings-body">{children}</div>
    {dirty && <div className="studio-settings-footer">
      <p>Unsaved changes</p>
      <div>
        <Button variant="secondary" type="button" disabled={busy} onClick={cancel}>Cancel</Button>
        <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
      </div>
    </div>}
  </>
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (dirty && !busy) save?.()
  }
  return <section className={'studio-settings-card' + (danger ? ' studio-danger-card' : '')} aria-labelledby={titleId}>
    <header><h2 id={titleId}>{title}</h2><p>{description}</p></header>
    {save ? <form onSubmit={submit}>{contents}</form> : contents}
  </section>
}

export function SettingsRow({ label, hint, htmlFor, children, actions }: {
  label: string
  hint: string
  htmlFor?: string
  children: ReactNode
  actions?: boolean
}) {
  return <div className="studio-settings-row">
    <div>
      {htmlFor ? <label htmlFor={htmlFor} className="studio-row-label">{label}</label>
        : <span className="studio-row-label">{label}</span>}
      <p>{hint}</p>
    </div>
    <div className={'studio-row-control' + (actions ? ' studio-row-actions' : '')}>{children}</div>
  </div>
}

export function settingsError(error: unknown) {
  const message = (error as { message?: unknown } | null)?.message
  return typeof message === 'string' ? message : 'Could not save. Try again.'
}
