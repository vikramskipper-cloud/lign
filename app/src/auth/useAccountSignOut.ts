import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'

export function useAccountSignOut() {
  const navigate = useNavigate()
  return async () => {
    const { error } = await supabase.auth.signOut({ scope: 'local' })
    if (error) {
      toast.error('Could not sign out. Try again.')
      return
    }
    navigate('/sign-in', { replace: true })
  }
}
