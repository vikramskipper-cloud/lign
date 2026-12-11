import { useId, useRef, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { toast } from 'sonner'
import { SettingsCard } from '@/features/organization/SettingsCard'
import { useCrmModule } from './module'
import { crmError, crmRpc } from './queries'
import { CrmSelect, MoreActions } from './controls'
import { Field } from './EnquiryFields'
import { discoveryFee } from './discoveryQuote'
import { useDiscoveryPresets, type DiscoveryPreset, type DiscoveryPresetDirectory, type DiscoveryPresetKind, type DiscoveryPresetTerms } from './discoveryPresets'
import { DialogClose, Modal, useConfirm } from '@/ui/dialog'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/ui/dropdown-menu'
import './crm.css'
import './discoveryPresets.css'

const groups = [
  { kind: 'service', heading: 'Services', label: 'service', description: 'Standard work, deliverables and fees you can reuse.' },
  { kind: 'template', heading: 'Quote templates', label: 'quote template', description: 'Complete offers for a standard service or fixed-price package.' },
] as const

const samples = {
  service: {
    name: 'Site measurement',
    work: 'Visit the site and measure the existing rooms and openings.',
    deliverable: 'A measured plan of the areas surveyed.',
    timing: 'Confirm a site date after acceptance.',
    next_step: 'We’ll contact you to arrange the visit.',
  },
  template: {
    name: 'Site visit and consultation',
    title: 'Site visit and design consultation',
    work: 'Visit the site and discuss your priorities, constraints and options.',
    deliverable: 'A written summary with recommendations for the next step.',
    timing: 'Confirm a visit date after acceptance.',
    next_step: 'We’ll arrange the visit and confirm who should attend.',
  },
}

type Editor = { kind: DiscoveryPresetKind; mode: 'create' | 'sample' | 'edit' | 'duplicate'; preset?: DiscoveryPreset }
const currencyNames = new Intl.DisplayNames(['en'], { type: 'currency' })

function presetError(error: unknown) {
  if (error && typeof error === 'object') {
    if ('details' in error && error.details === 'preset_name') return 'An active preset with this name already exists.'
    if ('code' in error && error.code === 'PT409') return 'This preset changed. Close and reopen it to review the latest version.'
  }
  return crmError(error, 'Could not save the preset. Try again.')
}

function initialTerms(editor: Editor, currency: string | null): DiscoveryPresetTerms {
  const { kind, mode, preset } = editor
  const content = preset ?? (mode === 'sample' ? samples[kind] : undefined)
  return {
    kind,
    name: mode === 'duplicate' && preset ? ('Copy of ' + preset.name).slice(0, 120) : content?.name ?? '',
    title: kind === 'template' ? preset?.title ?? (mode === 'sample' ? samples.template.title : '') : null,
    work: content?.work ?? '',
    deliverable: content?.deliverable ?? '',
    timing: content?.timing ?? '',
    next_step: content?.next_step ?? '',
    fee: preset?.fee ?? '',
    currency: preset?.currency ?? currency ?? '',
    complimentary: preset?.complimentary ?? false,
  }
}

function PresetEditor({ editor, org, directory, onClose, onSaved }: {
  editor: Editor; org: string; directory: DiscoveryPresetDirectory; onClose: () => void; onSaved: () => void
}) {
  const formId = useId()
  const saving = useRef(false)
  const initial = useRef(initialTerms(editor, directory.default_currency))
  const [draft, setDraft] = useState(initial.current)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [feeError, setFeeError] = useState('')
  const [currencyChanged, setCurrencyChanged] = useState(false)
  const dirty = (Object.keys(draft) as (keyof DiscoveryPresetTerms)[]).some((key) => draft[key] !== initial.current[key])
  const isTemplate = editor.kind === 'template'
  const label = isTemplate ? 'quote template' : 'service'
  const existing = editor.mode === 'edit' ? editor.preset : undefined
  const currencies = Object.keys(directory.currencies).map((value) => ({
    value, label: value + ' — ' + (currencyNames.of(value) ?? value),
  }))
  function update<K extends keyof DiscoveryPresetTerms>(field: K, value: DiscoveryPresetTerms[K]) {
    setDraft((current) => ({ ...current, [field]: value }))
    setError('')
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving.current) return
    setError('')
    setFeeError('')
    if (!draft.name.trim() || !draft.work.trim() || !draft.deliverable.trim() || !draft.timing.trim()
      || (isTemplate && (!draft.title?.trim() || !draft.next_step?.trim()))) {
      setError('Fill in the required terms.')
      return
    }
    if (!Object.hasOwn(directory.currencies, draft.currency)) {
      setFeeError('Choose a currency.')
      return
    }
    const fee = draft.complimentary ? '0' : draft.fee.trim()
    if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(fee) || (!draft.complimentary && Number(fee) <= 0)) {
      setFeeError('Enter a positive fee with up to 12 digits and two decimal places, or mark it complimentary.')
      return
    }
    if (directory.currencies[draft.currency] === 0 && !Number.isInteger(Number(fee))) {
      setFeeError('Enter a fee in whole yen.')
      return
    }
    saving.current = true
    setBusy(true)
    try {
      await crmRpc<string>('crm_save_discovery_preset', {
        p_org: org, p_preset: existing?.id ?? null, p_expected: existing?.version ?? null, p_data: { ...draft, fee },
      })
      onSaved()
      onClose()
      toast.success(existing ? 'Preset updated' : 'Preset added')
    } catch (failure) {
      setError(presetError(failure))
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  return <Modal size="md" title={existing ? 'Edit ' + label : editor.mode === 'duplicate' ? 'Duplicate ' + label : 'New ' + label}
    onClose={onClose} dirty={dirty} dismissDisabled={busy} className="lign-warm crm-modal"
    footer={<>
      <DialogClose type="button" data-modal-cancel disabled={busy}>Cancel</DialogClose>
      <button type="submit" form={formId} data-modal-primary disabled={busy || (Boolean(existing) && !dirty)}>
        {existing ? 'Save changes' : 'Add ' + label}
      </button>
    </>}>
    <form className="crm-fields" id={formId} onSubmit={save}>
      <Field label="Name"><input autoComplete="off" required maxLength={120} value={draft.name}
        onChange={(event) => update('name', event.target.value)} readOnly={busy} /></Field>
      {isTemplate && <Field label="Quote title"><input required maxLength={160} value={draft.title ?? ''}
        onChange={(event) => update('title', event.target.value)} readOnly={busy} /></Field>}
      <Field label="Work included"><textarea required rows={2} maxLength={2000} value={draft.work}
        onChange={(event) => update('work', event.target.value)} readOnly={busy} /></Field>
      <Field label="What the client receives"><textarea required rows={2} maxLength={2000} value={draft.deliverable}
        onChange={(event) => update('deliverable', event.target.value)} readOnly={busy} /></Field>
      <Field label="Typical timing"><input required maxLength={200} value={draft.timing}
        onChange={(event) => update('timing', event.target.value)} readOnly={busy} /></Field>
      <div className="crm-field-pair">
        <div className="crm-field">
          <label htmlFor={formId + '-currency'}>Currency</label>
          <CrmSelect id={formId + '-currency'} label="Currency" value={draft.currency} options={currencies}
            placeholder="Choose currency" searchable disabled={busy} onChange={(currency) => {
              if (currency === draft.currency) return
              setCurrencyChanged(Boolean(draft.fee && !draft.complimentary))
              setDraft((current) => ({ ...current, currency, fee: current.complimentary ? '0' : '' }))
              setFeeError('')
            }} />
        </div>
        <Field label="Total fee"><input inputMode="decimal" required={!draft.complimentary} maxLength={15}
          value={draft.complimentary ? '0' : draft.fee} onChange={(event) => { update('fee', event.target.value); setFeeError('') }}
          readOnly={busy || draft.complimentary} aria-invalid={Boolean(feeError)} aria-describedby={formId + '-fee-help'} /></Field>
      </div>
      <label className="crm-nd-suggestion"><input type="checkbox" checked={draft.complimentary} disabled={busy}
        onChange={(event) => { update('complimentary', event.target.checked); setFeeError('') }} /> Complimentary</label>
      <p id={formId + '-fee-help'} className={feeError ? 'crm-error' : 'crm-muted'} role={feeError ? 'alert' : undefined}>
        {feeError || (currencyChanged && !draft.complimentary && !draft.fee ? 'Enter the fee in the new currency.' :
          !directory.default_currency && !draft.currency ? 'Choose a supported currency for this preset.' : 'Include any applicable tax in the total the client will be asked to accept.')}
      </p>
      <Field label={isTemplate ? 'What happens after acceptance' : 'What happens after acceptance (optional)'}>
        <textarea rows={2} required={isTemplate} maxLength={500} value={draft.next_step ?? ''}
          onChange={(event) => update('next_step', event.target.value)} readOnly={busy} />
      </Field>
      {error && <p role="alert" className="crm-error">{error}</p>}
    </form>
  </Modal>
}

export default function DiscoveryPresetSettings({ org }: { org: string }) {
  const cache = useQueryClient()
  const refresh = () => cache.invalidateQueries({ queryKey: ['crm', 'discovery-presets', org] })
  const module = useCrmModule(org)
  const enabled = Boolean(module.data?.allowed && module.data.canManage)
  const query = useDiscoveryPresets(enabled ? org : undefined, true)
  const [editor, setEditor] = useState<Editor>()
  const [pendingArchive, setPendingArchive] = useState(false)
  const [error, setError] = useState('')
  const savingArchive = useRef(false)
  const confirm = useConfirm()
  if (module.isPending) return <p role="status">Loading discovery quotes…</p>
  if (module.isError) return <p role="alert">Could not check CRM access. <button type="button" className="auth-link" onClick={() => void module.refetch()}>Retry</button></p>
  if (!enabled) return <p>Turn on CRM in Modules to manage discovery quote presets.</p>
  if (query.isPending) return <p role="status">Loading quote presets…</p>
  if (query.isError || !query.data) return <p role="alert">Could not load quote presets. <button type="button" className="auth-link" onClick={() => void query.refetch()}>Retry</button></p>

  const directory = query.data

  async function archive(preset: DiscoveryPreset) {
    if (savingArchive.current) return
    savingArchive.current = true
    try {
      if (!await confirm({ title: 'Archive preset?', description: `“${preset.name}” will be removed from active presets.`,
        confirmLabel: 'Archive preset' })) return
      setPendingArchive(true)
      setError('')
      await crmRpc('crm_archive_discovery_preset', {
        p_org: org, p_preset: preset.id, p_expected: preset.version,
      })
      await refresh()
      toast.success('Preset archived')
    } catch (failure) {
      setError(presetError(failure))
      void query.refetch()
    } finally {
      savingArchive.current = false
      setPendingArchive(false)
    }
  }

  function presetRow(preset: DiscoveryPreset) {
    return <li key={preset.id} className="discovery-preset-row">
      <div>
        {preset.archived_at ? <strong>{preset.name}</strong> :
          <button className="discovery-preset-name" type="button" onClick={() => setEditor({ kind: preset.kind, mode: 'edit', preset })}>{preset.name}</button>}
        <p className="discovery-preset-scope" title={preset.work}>{preset.work}</p>
      </div>
      <span className="discovery-preset-price">{preset.complimentary ? 'Complimentary' : discoveryFee(preset.fee, preset.currency)}</span>
      <MoreActions label={'Actions for ' + preset.name}>
        {!preset.archived_at && <DropdownMenuItem onSelect={() => setEditor({ kind: preset.kind, mode: 'edit', preset })}>Edit</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => setEditor({ kind: preset.kind, mode: 'duplicate', preset })}>Duplicate</DropdownMenuItem>
        {!preset.archived_at && <>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={pendingArchive} onSelect={() => void archive(preset)}>Archive</DropdownMenuItem>
        </>}
      </MoreActions>
    </li>
  }

  return <div className="discovery-preset-settings">
    {error && <p role="alert" className="crm-error">{error}</p>}
    {groups.map((group) => {
      const presets = directory.presets.filter(({ kind }) => kind === group.kind)
      const active = presets.filter(({ archived_at }) => !archived_at)
      const archived = presets.filter(({ archived_at }) => archived_at)
      return <SettingsCard key={group.kind} title={group.heading} description={group.description}>
        <div className="discovery-preset-section">
          <div className="discovery-preset-toolbar">
            <span>{active.length} active</span>
            <button type="button" className="management-button" onClick={() => setEditor({ kind: group.kind, mode: 'create' })}>
              <Plus size={16} aria-hidden="true" /> New {group.label}
            </button>
          </div>
          {active.length ? <ul className="discovery-preset-list">{active.map(presetRow)}</ul> :
            <p className="discovery-preset-empty">No active {group.heading.toLowerCase()}.{' '}
              <button type="button" className="auth-link" onClick={() => setEditor({ kind: group.kind, mode: 'sample' })}>
                Start with an example
              </button>
            </p>}
          {archived.length > 0 && <details className="discovery-preset-archive">
            <summary>Archived ({archived.length})</summary>
            <ul className="discovery-preset-list">{archived.map(presetRow)}</ul>
          </details>}
        </div>
      </SettingsCard>
    })}
    {editor && <PresetEditor editor={editor} org={org} directory={directory} onClose={() => setEditor(undefined)}
      onSaved={() => { void refresh() }} />}
  </div>
}
