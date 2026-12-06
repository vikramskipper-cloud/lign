import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'

export interface DesignApprover {
  id: string
  workspace_member_id: string | null
  stakeholder_id: string | null
  role: string
  workspace_member: {
    status: string
    user_id: string
    profile: { id: string; display_name: string; email: string } | null
  } | null
  stakeholder: {
    status: string
    user_id: string | null
    display_name: string | null
    email: string
    profile: { id: string; display_name: string; email: string } | null
  } | null
}

export function useDesignApprovers(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['project', projectId, 'participants', 'design-approvers'],
    enabled: enabled && Boolean(projectId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('project_participants')
        .select(
          'id, workspace_member_id, stakeholder_id, role, ' +
            'workspace_member:workspace_members!project_participants_workspace_member_id_fkey(' +
            'status, user_id, profile:profiles!workspace_members_user_id_fkey(id, display_name, email)), ' +
            'stakeholder:stakeholders!project_participants_stakeholder_id_fkey(' +
            'status, user_id, display_name, email, profile:profiles!stakeholders_user_id_fkey(id, display_name, email))',
        )
        .eq('project_id', projectId)
        .eq('status', 'active')
        .eq('role', 'approver')
      if (error) throw error
      const participants = (data ?? []) as unknown as DesignApprover[]
      return participants.filter(
        ({ workspace_member, stakeholder }) =>
          (workspace_member?.status === 'active' && workspace_member.user_id) ||
          (stakeholder?.status === 'active' && stakeholder.user_id),
      )
    },
  })
}
