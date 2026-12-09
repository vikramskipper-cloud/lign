import { Select } from '@/ui/select'
import { useConfirm } from '@/ui/dialog'
import * as React from 'react'
import { Link, useNavigate } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Pencil, Archive, MoreVertical } from 'lucide-react'
import { Button } from '@/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/ui/dropdown-menu'
import { supabase } from '@/lib/supabase'
import { qk } from '@/lib/queryKeys'
import { invalidateAssetsForProject, invalidateNeighborsForAsset } from '@/features/shared/invalidate'
import { humanizeError } from '@/features/shared/errors'
import { EditAssetDialog } from '@/features/designs/EditAssetDialog'
import { DisciplineCombobox } from '@/features/disciplines/DisciplineCombobox'
import { relative, absolute } from '@/lib/formatDate'
import { StatusBadge } from '@/features/shared/StatusBadge'
import type { AssetRow } from '@/features/designs/queries'
import type { CollectionRow } from '@/features/collections/queries'
import type { DisciplineRow } from '@/features/disciplines/queries'

interface Props {
  asset: AssetRow
  collections: CollectionRow[]
  disciplines: DisciplineRow[]
  canEdit: boolean
  canArchive: boolean
  canEditProject: boolean
}

export function DetailsPanel({
  asset,
  collections,
  disciplines,
  canEdit,
  canArchive,
  canEditProject,
}: Props) {
  const confirmAction = useConfirm()

  const qc = useQueryClient()
  const navigate = useNavigate()
  const [editOpen, setEditOpen] = React.useState(false)

  const setCollection = useMutation({
    mutationFn: async (collectionId: string | null) => {
      const { error } = await supabase
        .from('design_assets')
        .update({ collection_id: collectionId })
        .eq('id', asset.id)
      if (error) throw error
    },
    onSuccess: () => {
      toast.success('Collection updated')
      qc.invalidateQueries({ queryKey: qk.asset(asset.id) })
      invalidateAssetsForProject(qc, asset.project_id)
      invalidateNeighborsForAsset(qc, asset.id)
    },
    onError: (err) => toast.error(humanizeError(err)),
  })

  const setDiscipline = useMutation({
    mutationFn: async (disciplineId: string | null) => {
      const { error } = await supabase
        .from('design_assets')
        .update({ discipline_id: disciplineId })
        .eq('id', asset.id)
      if (error) throw error
    },
    onSuccess: () => {
      toast.success('Discipline updated')
      qc.invalidateQueries({ queryKey: qk.asset(asset.id) })
      invalidateAssetsForProject(qc, asset.project_id)
    },
    onError: (err) => toast.error(humanizeError(err)),
  })

  const archive = useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from('design_assets')
        .update({ status: 'archived', archived_at: new Date().toISOString() })
        .eq('id', asset.id)
      if (error) throw error
    },
    onSuccess: () => {
      toast.success('Asset archived')
      invalidateAssetsForProject(qc, asset.project_id)
      qc.invalidateQueries({ queryKey: qk.asset(asset.id) })
      invalidateNeighborsForAsset(qc, asset.id)
      navigate(`/workspace/${asset.workspace_id}/project/${asset.project_id}/designs`)
    },
    onError: (err) => toast.error(humanizeError(err)),
  })

  const collection = collections.find((c) => c.id === asset.collection_id)
  const discipline = disciplines.find((d) => d.id === asset.discipline_id)

  return (
    <div className="space-y-4 p-3 text-sm">
      {asset.scope_proposal_revision_id&&<section className="space-y-2 rounded-lg border p-3"><h3 className="font-medium">Accepted partial scope</h3><p>This design covers {asset.accepted_requirement_ids?.length??0} accepted requirements. Its original scope stays attached as the brief evolves.</p><Link className="auth-link" to={`/workspace/${asset.workspace_id}/project/${asset.project_id}/proposal?revision=${asset.scope_proposal_revision_id}`}>View accepted proposal</Link></section>}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <p className="text-xs uppercase tracking-wide text-[var(--color-text-subtle)]">Asset</p>
          <p className="truncate text-sm font-semibold">{asset.name}</p>
          {asset.code && (
            <p className="font-mono text-xs text-[var(--color-text-muted)]">{asset.code}</p>
          )}
        </div>
        {(canEdit || canArchive) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Asset actions" className="h-7 w-7">
                <MoreVertical className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {canEdit && (
                <DropdownMenuItem onSelect={() => setEditOpen(true)}>
                  <Pencil className="h-4 w-4" />
                  Edit details
                </DropdownMenuItem>
              )}
              {canArchive && (
                <DropdownMenuItem
                  className="text-[var(--color-danger)]"
                  onSelect={async () => {
                    if ((await confirmAction({ title: 'Archive this asset?', description: "This asset will leave the active design list.", confirmLabel: "Archive asset", tone: 'danger' }))) archive.mutate()
                  }}
                >
                  <Archive className="h-4 w-4" />
                  Archive asset
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {asset.description && (
        <p className="text-xs text-[var(--color-text-muted)]">{asset.description}</p>
      )}

      <Field label="Status">
        <StatusBadge status={asset.status} />
      </Field>

      <Field label="Discipline">
        {canEdit ? (
          <DisciplineCombobox
            workspaceId={asset.workspace_id}
            projectId={asset.project_id}
            value={asset.discipline_id}
            onChange={(id) => setDiscipline.mutate(id)}
            canCreate={canEditProject}
            allowNone
            disabled={setDiscipline.isPending}
          />
        ) : (
          <span>{discipline?.name ?? <Muted>—</Muted>}</span>
        )}
      </Field>

      <Field label="Collection">
        {canEdit ? (
          <CollectionPicker
            collections={collections}
            value={asset.collection_id}
            onChange={(id) => setCollection.mutate(id)}
            disabled={setCollection.isPending}
          />
        ) : (
          <span>{collection?.name ?? <Muted>Unfiled</Muted>}</span>
        )}
      </Field>

      <Field label="Created">
        <span title={absolute(asset.created_at)}>{relative(asset.created_at)}</span>
      </Field>
      <Field label="Updated">
        <span title={absolute(asset.updated_at)}>{relative(asset.updated_at)}</span>
      </Field>

      <EditAssetDialog asset={asset} open={editOpen} onOpenChange={setEditOpen} />
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <p className="text-[10px] uppercase tracking-wide text-[var(--color-text-subtle)]">{label}</p>
      <div className="min-h-[24px]">{children}</div>
    </div>
  )
}
function Muted({ children }: { children: React.ReactNode }) {
  return <span className="text-[var(--color-text-subtle)]">{children}</span>
}

function CollectionPicker({
  collections,
  value,
  onChange,
  disabled,
}: {
  collections: CollectionRow[]
  value: string | null
  onChange: (id: string | null) => void
  disabled?: boolean
}) {
  return <Select label="Collection" value={value ?? ''} onChange={(id) => onChange(id || null)} disabled={disabled}
    options={[{ value: '', label: 'Unfiled' }, ...collections.map(({ id, name }) => ({ value: id, label: name }))]} />
}
