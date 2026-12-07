import { useQuery } from '@tanstack/react-query'
import { useSession } from './SessionProvider'
import { supabase } from '@/lib/supabase'

export function useProfileName() {
  const { user } = useSession()
  const query = useQuery({
    queryKey: ['profile-name', user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('profiles')
        .select('display_name')
        .eq('id', user!.id)
        .maybeSingle()
      if (error) throw error
      return data?.display_name as string | null
    },
  })
  const name = query.data ?? user?.user_metadata?.display_name ?? user?.user_metadata?.full_name
  return typeof name === 'string' && name.trim() ? name.trim() : null
}
