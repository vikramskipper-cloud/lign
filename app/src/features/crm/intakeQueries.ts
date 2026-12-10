import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { crmRpc } from './queries'

export const websiteFields = [
  ['phone', 'Phone'], ['company', 'Company'], ['projectType', 'Project type'], ['location', 'Location'],
  ['budget', 'Budget range'], ['timeline', 'Timeline'], ['message', 'Message'],
] as const
export type WebsiteFields = Record<typeof websiteFields[number][0], boolean>
export type WebsiteSettings = WebsiteFields & {
  thanks: string; destination: string | null; assignee: string | null; emailAssignee: boolean; emailLeadership: boolean
}
export type WebsiteForm = { anchor: string; settings: WebsiteSettings; token: string | null; paused?: boolean; webhookEnabled: boolean }
export type LiveWebsiteForm = { status?: 'live'; fields: WebsiteFields; thanks: string; studioName?: string; logoPath?: string | null; disciplines: Record<string, string> }

export type PublicWebsiteForm = LiveWebsiteForm | { status: 'paused'; studioName: string; logoPath?: string | null; website?: string | null }

export function websiteFormLink(token: string) {
  return window.location.origin + '/enquire/' + token
}

export function useWebsiteForm(org?: string) {
  const { user } = useSession()
  return useQuery({
    enabled: Boolean(user && org),
    queryKey: ['crm-intake', user?.id, org],
    queryFn: () => crmRpc<WebsiteForm | null>('crm_website_form_settings_for_studio', { p_org: org }),
  })
}
