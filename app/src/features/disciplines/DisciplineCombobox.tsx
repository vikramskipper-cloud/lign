import { Select } from '@/ui/select'
import * as React from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Plus, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { qk } from '@/lib/queryKeys'
import { useSession } from '@/auth/SessionProvider'
import { humanizeError, validateName } from '@/features/shared/errors'
import { useDisciplines } from './queries'

interface Props {
  workspaceId: string
  projectId: string
  value: string | null
  onChange: (id: string | null) => void
  canCreate: boolean
  allowNone?: boolean
  disabled?: boolean
}

/**
 * Combobox used inside CreateAssetDialog + DetailsPanel picker.
 * If the typed string doesn't match any discipline and canCreate is true,
 * offers "+ Create '{typed}'".
 */
export function DisciplineCombobox({
  workspaceId,
  projectId,
  value,
  onChange,
  canCreate,
  allowNone = false,
  disabled,
}: Props) {
  const { data } = useDisciplines(projectId)
  const items = data ?? []
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState('')
  const qc = useQueryClient()
  const { user } = useSession()

  const q = query.trim().toLowerCase()
  const filtered = q
    ? items.filter((d) => d.name.toLowerCase().includes(q))
    : items
  const exactMatch = q && items.some((d) => d.name.toLowerCase() === q)

  const create = useMutation({
    mutationFn: async (name: string) => {
      const err = validateName(name, 80)
      if (err) throw new Error(err)
      const { data, error } = await supabase
        .from('disciplines')
        .insert({
          workspace_id: workspaceId,
          project_id: projectId,
          name: name.trim(),
          created_by_profile_id: user?.id,
        })
        .select('id')
        .single()
      if (error) throw error
      return data.id as string
    },
    onSuccess: (id) => {
      qc.invalidateQueries({ queryKey: qk.disciplines(projectId) })
      onChange(id)
      setOpen(false)
      setQuery('')
    },
    onError: (err) => toast.error(humanizeError(err)),
  })

  return <Select open={open} onOpenChange={setOpen} label="Discipline" value={value ?? ''} placeholder={items.find(({ id }) => id === value)?.name ?? 'Select discipline…'}
    disabled={disabled} searchLabel="Search disciplines" searchPlaceholder="Search or create…"
    onSearchChange={setQuery} emptyMessage={q ? 'No matching disciplines.' : 'No disciplines yet.'}
    options={[
      ...filtered.map(({ id, name }) => ({ value: id, label: name })),
      ...(value && allowNone ? [{ value: 'clear', label: 'Clear', icon: <X size={16} aria-hidden="true" /> }] : []),
      ...(q && !exactMatch && canCreate ? [{
        value: 'create', label: `Create "${query.trim()}"`, icon: <Plus size={16} aria-hidden="true" />, disabled: create.isPending, keepOpen: true,
      }] : []),
    ]}
    onChange={(id) => {
      if (id === 'create') create.mutate(query)
      else onChange(id === 'clear' ? null : id)
    }} />
}
