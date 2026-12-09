import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { qk } from '@/lib/queryKeys'
import type { RegionalDefaults } from '@/features/organization/preferences'

export interface WorkspaceRow {
  id: string
  name: string
  slug: string
  status: string
  /** APP 015: the owning organisation. */
  organization_id: string
  created_at?: string
}

export interface ProjectRow {
  id: string
  workspace_id: string
  name: string
  slug: string
  status: string
  description: string | null
  code: string | null
  client_company: string | null
  client_contact_name: string | null
  client_email: string | null
  client_phone: string | null
  archived_at: string | null
  created_at: string
  updated_at: string
  regional_defaults?: RegionalDefaults | null
}

const PROJECT_COLS =
  'id, workspace_id, name, slug, status, description, code, client_company, client_contact_name, client_email, client_phone, archived_at, created_at, updated_at, regional_defaults'

/** All workspaces the caller can see (via workspace_members RLS). */
export function useWorkspaces() {
  return useQuery({
    queryKey: qk.workspaces(),
    queryFn: async (): Promise<WorkspaceRow[]> => {
      const { data, error } = await supabase
        .from('workspaces')
        .select('id, name, slug, status, organization_id, created_at')
        .order('name')
      if (error) throw error
      return data ?? []
    },
  })
}

export function useWorkspace(id: string | undefined) {
  return useQuery({
    queryKey: id ? qk.workspace(id) : ['workspace', 'none'],
    enabled: Boolean(id),
    queryFn: async (): Promise<WorkspaceRow | null> => {
      const { data, error } = await supabase
        .from('workspaces')
        .select('id, name, slug, status, organization_id, created_at')
        .eq('id', id as string)
        .maybeSingle()
      if (error) throw error
      return data
    },
  })
}

/** Projects inside a workspace, visible to the caller. Ordered by updated_at desc. */
export function useProjects(wsId: string | undefined) {
  return useQuery({
    queryKey: wsId ? qk.projects(wsId) : ['workspace', 'none', 'projects'],
    enabled: Boolean(wsId),
    queryFn: async (): Promise<ProjectRow[]> => {
      const { data, error } = await supabase
        .from('project_directory')
        .select(PROJECT_COLS)
        .eq('workspace_id', wsId as string)
        .is('archived_at', null)
        .order('updated_at', { ascending: false })
      if (error) throw error
      return (data ?? []) as ProjectRow[]
    },
  })
}

export function useProject(id: string | undefined) {
  return useQuery({
    queryKey: id ? qk.project(id) : ['project', 'none'],
    enabled: Boolean(id),
    queryFn: async (): Promise<ProjectRow | null> => {
      const { data, error } = await supabase
        .from('project_directory')
        .select(PROJECT_COLS)
        .eq('id', id as string)
        .maybeSingle()
      if (error) throw error
      return data as ProjectRow | null
    },
  })
}
