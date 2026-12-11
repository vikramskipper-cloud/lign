import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { crmRpc } from '@/features/crm/queries'

type EnquiryContext = {
  request: string | null
  location: string | null
  clientBudget: string | null
  targetTiming: string | null
}

export function BriefEnquiryContext({ projectId }: { projectId: string }) {
  const { user } = useSession()
  const context = useQuery({
    queryKey: ['crm', user?.id, 'brief-enquiry-context', projectId],
    enabled: Boolean(user),
    queryFn: () => crmRpc<EnquiryContext | null>('crm_project_brief_enquiry', { p_project: projectId }),
  })

  if (context.isError) return <p className="brief-save-state" role="status">
    Couldn't load enquiry details. <button type="button" className="brief-link" onClick={() => void context.refetch()}>Retry</button>
  </p>
  if (!context.data) return null

  const entries = [
    ['What the client asked for', context.data.request],
    ['Site location', context.data.location],
    ['Client-stated budget', context.data.clientBudget],
    ['Target timing', context.data.targetTiming],
  ].filter(([, value]) => value)
  if (!entries.length) return null

  return <aside aria-label="From the enquiry" className="brief-enquiry-context">
    <div><h2>From the enquiry</h2><span>Studio only</span></div>
    <dl>
      {entries.map(([label, value]) => <div key={label}>
        <dt>{label}</dt>
        <dd>{value}</dd>
      </div>)}
    </dl>
  </aside>
}
