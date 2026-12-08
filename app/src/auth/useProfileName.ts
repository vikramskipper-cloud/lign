import { useQuery } from '@tanstack/react-query'
import { useSession } from './SessionProvider'
import { supabase } from '@/lib/supabase'

export function usePersonalProfile() {
  const { user } = useSession()
  const id = user?.id
  return useQuery({
    queryKey: ['profile-name', user?.id],
    enabled: Boolean(id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('profiles')
        .select('display_name, avatar_url')
        .eq('id', id!)
        .maybeSingle()
      if (error) throw error
      return data
    },
  })
}

export function useProfileName() {
  const { user } = useSession()
  const { data } = usePersonalProfile()
  const name = data?.display_name ?? user?.user_metadata?.display_name ?? user?.user_metadata?.full_name
  return typeof name === 'string' && name.trim() ? name.trim() : null
}
