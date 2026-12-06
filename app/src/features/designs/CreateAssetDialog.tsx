import * as React from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogBody,
} from '@/ui/dialog'
import { Button } from '@/ui/button'
import { Input } from '@/ui/input'
import { FormRow } from '@/ui/form-row'
import { supabase } from '@/lib/supabase'
import { useSession } from '@/auth/SessionProvider'
import { qk } from '@/lib/queryKeys'
import { invalidateAssetsForProject, invalidateAllNeighbors } from '@/features/shared/invalidate'
import { humanizeError, validateName } from '@/features/shared/errors'
import { planningRpc } from '@/features/planning/queries'
import { DisciplineCombobox } from '@/features/disciplines/DisciplineCombobox'

interface Props {
  workspaceId: string
  projectId: string
  presetCollectionId?: string | null
  canCreateDiscipline: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function CreateAssetDialog({
  workspaceId,
  projectId,
  presetCollectionId,
  canCreateDiscipline,
  open,
  onOpenChange,
}: Props) {
  const qc = useQueryClient()
  const { user } = useSession()
  const [name, setName] = React.useState('')
  const [code, setCode] = React.useState('')
  const [description, setDescription] = React.useState('')
  const [disciplineId, setDisciplineId] = React.useState<string | null>(null)
  const [error, setError] = React.useState<string | undefined>()
  const [scopeId,setScopeId]=React.useState('')
  const [requirementIds,setRequirementIds]=React.useState<string[]>([])
  const scopes=useQuery({queryKey:['partial-design-scopes',user?.id,projectId],enabled:open,queryFn:()=>planningRpc<{fullAllowed:boolean;scopes:{id:string;number:number;requirements:{id:string;code:string;title:string}[]}[]}>('get_partial_design_scopes',{p_project_id:projectId})})
  const scoped=!scopes.data?.fullAllowed
  const selectedScope=scopes.data?.scopes.find(s=>s.id===scopeId)


  React.useEffect(() => {
    if (!open) {
      setScopeId('')
      setRequirementIds([])
      setName('')
      setCode('')
      setDescription('')
      setDisciplineId(null)
      setError(undefined)
    }
  }, [open])

  const mutation = useMutation({
    mutationFn: async () => {
      if(!scopes.data||scopes.isError||scoped&&(!selectedScope||!requirementIds.length))throw new Error('Choose an accepted proposal and requirements before creating a design.')
      const { error } = await supabase.from('design_assets').insert({
        scope_proposal_revision_id:scoped?scopeId:null,
        accepted_requirement_ids:scoped?requirementIds:[],
        workspace_id: workspaceId,
        project_id: projectId,
        collection_id: presetCollectionId ?? null,
        discipline_id: disciplineId,
        name: name.trim(),
        code: code.trim() || null,
        description: description.trim() || null,
        created_by_profile_id: user?.id,
      })
      if (error) throw error
    },
    onSuccess: () => {
      toast.success('Asset created')
      invalidateAssetsForProject(qc, projectId)
      invalidateAllNeighbors(qc)
      qc.invalidateQueries({ queryKey: qk.disciplines(projectId) })
      onOpenChange(false)
    },
    onError: (err) => toast.error(humanizeError(err)),
  })

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const nameErr = validateName(name)
    setError(nameErr ?? undefined)
    if (nameErr) return
    mutation.mutate()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>New design asset</DialogTitle>
        </DialogHeader>
        <form className="modal-form" onSubmit={onSubmit}>
          <DialogBody className="space-y-4">
            {scopes.isLoading ? (
              <p role="status">Loading accepted design scope…</p>
            ) : scopes.isError ? (
              <p role="alert">
                Could not load accepted scope.{' '}
                <button
                  type="button"
                  className="auth-link"
                  onClick={() => void scopes.refetch()}
                >
                  Retry
                </button>
              </p>
            ) : (
              scoped && (
                <fieldset className="space-y-3 rounded-lg border p-3">
                  <legend className="px-1 text-sm font-medium">
                    Accepted design scope
                  </legend>
                  <p className="text-xs">
                    This project has a partially agreed brief. Choose the accepted
                    proposal and requirements this design covers. Its scope is
                    preserved with the asset.
                  </p>
                  <label className="block text-sm">
                    Accepted proposal
                    <select
                      aria-label="Accepted proposal"
                      className="auth-field mt-1 w-full"
                      value={scopeId}
                      disabled={mutation.isPending}
                      onChange={(e) => {
                        setScopeId(e.target.value)
                        setRequirementIds([])
                      }}
                    >
                      <option value="">Choose a proposal</option>
                      {scopes.data?.scopes.map((s) => (
                        <option key={s.id} value={s.id}>
                          Proposal revision {s.number}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="max-h-48 space-y-2 overflow-y-auto">
                    {selectedScope?.requirements.map((r) => (
                      <label key={r.id} className="flex items-start gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={requirementIds.includes(r.id)}
                          disabled={mutation.isPending}
                          onChange={(e) =>
                            setRequirementIds(
                              e.target.checked
                                ? [...requirementIds, r.id]
                                : requirementIds.filter((id) => id !== r.id),
                            )
                          }
                        />
                        {r.code} · {r.title}
                      </label>
                    ))}
                  </div>
                  {selectedScope && !selectedScope.requirements.length && (
                    <p className="text-sm">
                      This proposal has no active requirements available for new
                      designs.
                    </p>
                  )}
                </fieldset>
              )
            )}
            <FormRow htmlFor="a-name" label="Name" required error={error}>
              <Input
                id="a-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoFocus
                disabled={mutation.isPending}
                placeholder="Kitchen layout"
              />
            </FormRow>
            <FormRow
              htmlFor="a-code"
              label="Code"
              hint="Optional short label (e.g. KIT-014)."
            >
              <Input
                id="a-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                disabled={mutation.isPending}
              />
            </FormRow>
            <FormRow label="Discipline" hint="What kind of design is this?">
              <DisciplineCombobox
                workspaceId={workspaceId}
                projectId={projectId}
                value={disciplineId}
                onChange={setDisciplineId}
                canCreate={canCreateDiscipline}
                allowNone
                disabled={mutation.isPending}
              />
            </FormRow>
            <FormRow htmlFor="a-desc" label="Description">
              <Input
                id="a-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                disabled={mutation.isPending}
              />
            </FormRow>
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
            <Button
              type="submit"
              size="sm"
              disabled={
                mutation.isPending ||
                scopes.isLoading ||
                scopes.isError ||
                !scopes.data ||
                (scoped && !requirementIds.length)
              }
            >
              {mutation.isPending ? 'Creating…' : 'Create asset'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
