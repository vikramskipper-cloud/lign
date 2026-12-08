import * as React from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogBody,
} from '@/ui/dialog'
import { Button } from '@/ui/button'
import { Input } from '@/ui/input'
import { FormRow } from '@/ui/form-row'
import { supabase } from '@/lib/supabase'
import { qk } from '@/lib/queryKeys'
import { humanizeError, validateName } from '@/features/shared/errors'
import type { ProjectRow } from '@/shell/queries'
import { SettingsPicker } from '@/features/organization/SettingsPicker'
import { currencyChoices, zoneChoices } from '@/features/organization/regionalChoices'
import { defaultRegional } from '@/features/organization/preferences'
import '@/features/organization/navigation.css'

import type { ClientDetails } from './ClientDetailsFields'
const ClientDetailsFields = React.lazy(() => import('./ClientDetailsFields'))
const detailsFrom = (p:ProjectRow):ClientDetails => ({clientCompany:p.client_company??'',clientContactName:p.client_contact_name??'',clientEmail:p.client_email??'',clientPhone:p.client_phone??''})

interface Props {
  project: ProjectRow
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function EditProjectDialog({ project, open, onOpenChange }: Props) {
  const qc = useQueryClient()
  const [name, setName] = React.useState(project.name)
  const [code, setCode] = React.useState(project.code ?? '')
  const [description, setDescription] = React.useState(project.description ?? '')
  const [clientDetails,setClientDetails] = React.useState(()=>detailsFrom(project))
  const [timeZone, setTimeZone] = React.useState(project.regional_defaults?.timeZone ?? defaultRegional.timeZone)
  const [currency, setCurrency] = React.useState(project.regional_defaults?.currency ?? defaultRegional.currency)
  const timezones = React.useMemo(() => zoneChoices(project.regional_defaults?.timeZone ?? defaultRegional.timeZone), [project.regional_defaults?.timeZone])
  const [error, setError] = React.useState<string | undefined>()

  React.useEffect(() => {
    if (open) {
      setClientDetails(detailsFrom(project))
      setName(project.name)
      setCode(project.code ?? '')
      setDescription(project.description ?? '')
      setTimeZone(project.regional_defaults?.timeZone ?? defaultRegional.timeZone)
      setCurrency(project.regional_defaults?.currency ?? defaultRegional.currency)
      setError(undefined)
    }
  }, [open, project])

  const mutation = useMutation({
    mutationFn: async () => {
      const changeRegion = timeZone !== (project.regional_defaults?.timeZone ?? defaultRegional.timeZone)
        || currency !== (project.regional_defaults?.currency ?? defaultRegional.currency)
      const { error } = await supabase.rpc('update_project_details',{
        p_project_id:project.id,p_name:name.trim(),p_code:code.trim()||null,p_description:description.trim()||null,
        p_client_company:clientDetails.clientCompany,p_client_contact_name:clientDetails.clientContactName,
        p_client_email:clientDetails.clientEmail,p_client_phone:clientDetails.clientPhone,
        ...(changeRegion ? { p_time_zone: timeZone, p_currency: currency } : {}),
      })
      if (error) throw error
    },
    onSuccess: () => {
      toast.success('Project updated')
      qc.invalidateQueries({ queryKey: qk.project(project.id) })
      qc.invalidateQueries({ queryKey: qk.projects(project.workspace_id) })
      qc.invalidateQueries({ queryKey: ['project-portfolio'] })
      onOpenChange(false)
    },
    onError: (err) => setError(humanizeError(err)),
  })

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const err = validateName(name)
    setError(err ?? undefined)
    if (err) return
    mutation.mutate()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md" className="lign-warm project-dialog">
        <DialogHeader>
          <DialogTitle>Edit project</DialogTitle>
          <DialogDescription>
            Slug can't be changed once the project is created.
          </DialogDescription>
        </DialogHeader>
        <form className="modal-form" onSubmit={onSubmit}>
          <DialogBody className="space-y-4">
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <FormRow htmlFor="ep-name" label="Name" required>
              <Input
                id="ep-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={120}
                autoFocus
                disabled={mutation.isPending}
              />
            </FormRow>
            <FormRow
              htmlFor="ep-code"
              label="Code"
              hint="Optional short label (e.g. KIT-2026)."
            >
              <Input
                id="ep-code"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                maxLength={16}
                disabled={mutation.isPending}
              />
            </FormRow>
            <FormRow htmlFor="ep-desc" label="Description">
              <Input
                id="ep-desc"
                maxLength={280}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                disabled={mutation.isPending}
              />
            </FormRow>
            <React.Suspense fallback={<p>Loading client details…</p>}>
              <ClientDetailsFields
                value={clientDetails}
                onChange={setClientDetails}
                disabled={mutation.isPending}
              />
            </React.Suspense>
            <details>
              <summary className="management-text-button">Regional defaults</summary>
              <div className="mt-3 space-y-3">
                <FormRow htmlFor="ep-time-zone" label="Time zone">
                  <SettingsPicker id="ep-time-zone" label="Time zone" value={timeZone} choices={timezones}
                    disabled={mutation.isPending} onChange={setTimeZone} />
                </FormRow>
                <FormRow htmlFor="ep-currency" label="Currency">
                  <SettingsPicker id="ep-currency" label="Currency" value={currency} choices={currencyChoices(currency)}
                    disabled={mutation.isPending} onChange={setCurrency} />
                </FormRow>
              </div>
            </details>
          </DialogBody>
          <DialogFooter>
            <Button
              data-modal-cancel
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={mutation.isPending}>
              {mutation.isPending ? 'Saving…' : 'Save changes'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
