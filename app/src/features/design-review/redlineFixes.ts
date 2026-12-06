import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'

export interface RedlinePerson {
  id: string
  name: string
}

export interface RedlineFix {
  annotationId: string
  assigneeId: string
  dueOn: string | null
  token: string
}

export function useRedlineFixes(versionId: string, enabled: boolean) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['design-redline-fixes', user?.id, versionId],
    enabled: Boolean(versionId && user && enabled),
    refetchInterval: 15000,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .rpc('get_design_redline_fixes', { p_version_id: versionId })
        .abortSignal(signal)
      if (error) throw error
      return data as {
        canAssign: boolean
        people: RedlinePerson[]
        fixes: RedlineFix[]
      } | null
    },
  })
}

export function redlineAssignmentText(
  fix: RedlineFix,
  people: RedlinePerson[],
) {
  const name =
    people.find((person) => person.id === fix.assigneeId)?.name ??
    'Former team member'
  const date = fix.dueOn
    ? new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium',
        timeZone: 'UTC',
      }).format(new Date(fix.dueOn + 'T00:00:00Z'))
    : null
  return name + (date ? ' · Due ' + date : '')
}
