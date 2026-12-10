import { createBrowserRouter, Navigate, Outlet, useLocation, type RouteObject } from 'react-router'
import { useAccessCheck } from '@/auth/useAccessCheck'
import { useIsDedicatedPlatformAdmin } from '@/features/access/accessRequests'
import { StartupLoader } from '@/ui/full-page-loader'
import { LoadingPage } from '@/ui/loading-page'
import { AuthGate } from '@/auth/AuthGate'
import { SignInScreen } from '@/auth/SignInScreen'
import { AccountHome } from '@/features/oversight/AccountHome'
import { OrgPeopleScreen, OrgPeopleHandle } from '@/features/workspaces/OrgPeopleScreen'
import { WorkspacePeopleScreen } from '@/features/access/WorkspacePeopleScreen'
import { WorkspaceSettingsScreen } from '@/features/access/WorkspaceSettingsScreen'
import {LegacyWorkspaceRedirect,LegacySettingsRedirect} from '@/shell/NavigationRedirects'
import { ProjectPeopleScreen } from '@/features/access/ProjectPeopleScreen'
import { InviteClaimScreen } from '@/auth/InviteClaimScreen'
import { OrgInviteClaimScreen } from '@/auth/OrgInviteClaimScreen'
import { DeepLinkResolver } from '@/auth/DeepLinkResolver'
import { RootLayout } from '@/shell/RootLayout'
import { useNavigationContext } from '@/shell/navigationContext'
import { WorkspaceLayout } from '@/shell/WorkspaceLayout'
import {

} from '@/routes/stubs'
import {
  ProjectOverviewScreen,
  ProjectOverviewHandle,
} from '@/features/projects/ProjectOverviewScreen'
import { DesignsScreen, DesignsHandle } from '@/features/designs/DesignsScreen'
import {
  WorkspaceReviewsScreen,
  WorkspaceReviewsHandle,
} from '@/features/reviews/WorkspaceReviewsScreen'
import {
  ProjectReviewsScreen,
  ProjectReviewsHandle,
} from '@/features/reviews/ProjectReviewsScreen'
import {
  WorkspaceApprovalsScreen,
  WorkspaceApprovalsHandle,
} from '@/features/approvals/WorkspaceApprovalsScreen'
import {
  ProjectApprovalsScreen,
  ProjectApprovalsHandle,
} from '@/features/approvals/ProjectApprovalsScreen'
import {
  WorkspaceRequirementsScreen,
  WorkspaceRequirementsHandle,
} from '@/features/requirements/WorkspaceRequirementsScreen'
import {
  ProjectRequirementsScreen,
  ProjectRequirementsHandle,
} from '@/features/requirements/ProjectRequirementsScreen'
import {
  WorkspaceReleasesScreen,
  WorkspaceReleasesHandle,
} from '@/features/releases/WorkspaceReleasesScreen'
import { InboxScreen, InboxHandle } from '@/features/notifications/InboxScreen'
import {
  ProjectReleasesScreen,
  ProjectReleasesHandle,
} from '@/features/releases/ProjectReleasesScreen'

function VersionDeepLink(){return <DeepLinkResolver kind="version"/>}

function ReviewDeepLink() {
  return <DeepLinkResolver kind="review" />
}
function ApprovalDeepLink() {
  return <DeepLinkResolver kind="approval" />
}
function ApproverDeepLink() {
  return <DeepLinkResolver kind="approver" />
}
function CommentDeepLink() {
  return <DeepLinkResolver kind="comment" />
}
function AnnotationDeepLink() {
  return <DeepLinkResolver kind="annotation" />
}
function ReviewerDeepLink() {
  return <DeepLinkResolver kind="reviewer" />
}
function RequirementDeepLink() {
  return <DeepLinkResolver kind="requirement" />
}
function ReleaseDeepLink() {
  return <DeepLinkResolver kind="release" />
}
function NotificationDeepLink() {
  return <DeepLinkResolver kind="notification" />
}

/**
 * Nothing renders the dashboard chrome until we know the account has a
 * workspace to render it for.
 *
 * Without this, first run painted three layouts in a row: the warm sign-in
 * page, then RootLayout's full header and rail with a spinner inside it, then
 * the two-column /welcome page — because the needsWorkspace test lived inside
 * AccountHome, one level BELOW the chrome. Hoisting it above RootLayout means
 * the chrome is never built for an account about to be sent elsewhere.
 */
function RequireWorkspace() {
  const { pathname } = useLocation()
  const access = useAccessCheck()
  const operator = useIsDedicatedPlatformAdmin()
  if (pathname === '/account' || pathname.startsWith('/account/')) return <Outlet />
  if (access.isLoading || operator.isLoading) return <StartupLoader />
  if (operator.data) return <Navigate to="/admin" replace />
  if (access.data?.needsWorkspace) return <Navigate to="/welcome" replace />
  return <Outlet />
}

function RequireStudio() {
  const context = useNavigationContext()
  if (context.isLoading) return <LoadingPage label="Loading studio access" />
  if (context.isMember) return <Outlet />
  if (context.isError) return (
    <div className="management-page" role="alert">
      <p>Could not check studio access.</p>
      <button className="management-button" onClick={() => void context.refresh()}>Retry</button>
    </div>
  )
  return <Navigate to="/shared-projects" replace />
}

function Gated() {
  return (
    <AuthGate>
      <Outlet />
    </AuthGate>
  )
}

/**
 * Redirect that carries the query string and hash across.
 *
 * `<Navigate to="/x">` drops them, which here would silently discard the
 * ?returnTo= on the legacy /signin alias — turning a deep link into a landing
 * on the dashboard — and the ?ws= on /.
 */
function Alias({ to }: { to: string }) {
  const { search, hash } = useLocation()
  return <Navigate to={`${to}${search}${hash}`} replace />
}

const routes: RouteObject[] = [
  // Canonical auth paths are hyphenated. The unhyphenated spellings are kept
  // as redirects, not duplicates: password-reset emails already in inboxes
  // point at /signin, and one page served from two URLs is the thing this
  // rename is undoing.
  { path: '/sign-in', element: <SignInScreen /> },
  { path: '/admin/sign-in', element: <SignInScreen platform /> },
  { path: '/access-requests', element: <Alias to="/admin" /> },
  {
    path: '/admin',
    lazy: () => import('@/features/platform-admin/PlatformAdminPortal'),
    children: [
      { index: true, lazy: () => import('@/features/access/access-requests.route') },
      { path: 'owners', lazy: () => import('@/features/platform-admin/OwnerAccounts') },
    ],
  },
  { path: '/signin', element: <Alias to="/sign-in" /> },
  { path: '/sign-up', element: <Navigate to="/request-access" replace /> },
  { path: '/signup', element: <Navigate to="/request-access" replace /> },
  { path: '/set-password', lazy: () => import('@/auth/SetPasswordScreen').then(({ SetPasswordScreen }) => ({ Component: SetPasswordScreen })) },
  { path: '/reset-password', lazy: () => import('@/auth/ResetPasswordScreen').then(({ ResetPasswordScreen }) => ({ Component: ResetPasswordScreen })) },
  // Public and ungated: an applicant has no account yet. Not a sign-up
  // form — it creates no session, only a row an admin triages.
  { path: '/discovery-quote', lazy: () => import('@/features/crm/PublicDiscoveryQuote') },
  { path: '/enquire/:intake_token', lazy: () => import('@/features/crm/PublicEnquiry') },
  { path: '/request-access', lazy: () => import('@/auth/request-access.route') },
  { path: '/invite/:token', element: <InviteClaimScreen /> },
  { path: '/org-invite/:token', element: <OrgInviteClaimScreen /> },
  // The account home lives at /dashboard and "/" is its front door. This sits
  // OUTSIDE Gated deliberately: a signed-out visit to "/" then bounces as
  // /sign-in?returnTo=/dashboard, so the post-login destination is the real
  // path rather than another redirect hop.
  { path: '/', element: <Alias to="/dashboard" /> },
  {
    element: <Gated />,
    children: [
      // Signed in, but nothing to open. Deliberately OUTSIDE RootLayout: the
      // nav rail and workspace switcher would have nothing to show.
      { path: '/no-access', lazy: () => import('@/auth/NoAccessScreen').then(({ NoAccessScreen }) => ({ Component: NoAccessScreen })) },
      // First run. Outside RootLayout for the same reason /no-access is:
      // there is no workspace yet, so the rail has nothing to show.
      { path: '/welcome', lazy: () => import('@/auth/CreateWorkspaceScreen').then(({ CreateWorkspaceScreen }) => ({ Component: CreateWorkspaceScreen })) },
      {
        element: <RequireWorkspace />,
        children: [
          {
            element: <RootLayout />,
            children: [
              { path: '/dashboard', element: <AccountHome /> },
              { path: '/account/:account_tab?', lazy: () => import('@/features/account/AccountScreen') },
              {
                element: <RequireStudio />,
                children: [
                  { path: '/my-work', element:<Alias to="/overview"/> },
                  {path:'/overview',lazy:()=>import('@/features/oversight/OrganizationHome').then(m=>({Component:m.default}))},
                  {path:'/projects',lazy:()=>import('@/shell/WorkspaceDirectory')},
                  {path:'/crm/:section?/:recordId?',lazy:()=>import('@/features/crm/CrmScreen')},
                  {path:'/settings',element:<Alias to="/settings/organisation"/>},
                  {path:'/settings/disciplines/:disciplineId/brief',lazy:()=>import('@/features/organization/SettingsScreen')},
                  {path:'/settings/:settings_tab',lazy:()=>import('@/features/organization/SettingsScreen')},
                  { path: '/messages', lazy: () => import('@/features/messages/MessagesScreen') },
                  { path: '/org/:org_id/overview', lazy: () => import('@/features/oversight/overview.route'), handle: { crumb: 'Studio overview' } },
                  { path: '/people', lazy: () => import('@/features/access/PeopleScreen'), handle: { crumb: 'People' } },
                  { path: '/org/:org_id/access', lazy: () => import('@/features/access/directory.route'), handle: { crumb: 'People' } },
                  { path: '/org/:org_id/settings', element:<LegacySettingsRedirect/> },
                  { path: '/library', lazy: () => import('@/features/library/LibraryScreen'), handle: { crumb: 'Library' } },
                  { path: '/org/:org_id/library', lazy: () => import('@/features/library/LibraryScreen'), handle: { crumb: 'Library' } },
                  { path: '/org/:org_id/people', element: <OrgPeopleScreen />, handle: OrgPeopleHandle },
                ],
              },
              { path: '/shared-projects', lazy: () => import('@/features/shared-projects/SharedProjectsScreen') },
              { path: '/shared-projects/:projectId/delivery', lazy: () => import('@/features/shared-projects/GuestDeliveryScreen') },
              {path:'/projects/:proj_id',lazy:()=>import('@/shell/ProjectLayout'),handle:{navMode:'project'},children:[
                {path:'brief',lazy:()=>import('@/features/project-requirements/BriefViewLayout'),children:[
                  {index:true,lazy:()=>import('@/features/briefs/ProjectBriefScreen').then(m=>({Component:m.ProjectBriefScreen}))},
                  {path:'requirements',lazy:()=>import('@/features/project-requirements/RequirementsView')},
                ]},
              ]},
              { path: '/inbox', element: <InboxScreen /> },
              { path: '/org/:org_id/inbox', element: <InboxScreen /> },
              { path: '/notifications', element: <InboxScreen /> },
              { path: '/org/:org_id/notifications', element: <InboxScreen /> },
              {path:'/workspaces',element:<LegacyWorkspaceRedirect/>},
              {path:'/workspaces/:id',element:<LegacyWorkspaceRedirect/>},
              {path:'/workspaces/:id/projects',element:<LegacyWorkspaceRedirect/>},
              { path: '/workspace-picker', element: <Alias to="/workspaces" /> },
              { path: '/deep/version/:id', element: <VersionDeepLink/> },
              { path: '/deep/review/:id', element: <ReviewDeepLink /> },
              { path: '/deep/reviewer/:id', element: <ReviewerDeepLink /> },
              { path: '/deep/approval/:id', element: <ApprovalDeepLink /> },
              { path: '/deep/approver/:id', element: <ApproverDeepLink /> },
              { path: '/deep/comment/:id', element: <CommentDeepLink /> },
              { path: '/deep/annotation/:id', element: <AnnotationDeepLink /> },
              { path: '/deep/requirement/:id', element: <RequirementDeepLink /> },
              { path: '/deep/release/:id', element: <ReleaseDeepLink /> },
              { path: '/deep/notification/:id', element: <NotificationDeepLink /> },
              {
                path: '/workspace/:ws_id',
                element: <WorkspaceLayout />,
                handle: WorkspaceLayout.handle,
                children: [
                  { index: true, element: <Navigate to="projects" replace /> },
                  { path: 'overview', lazy: () => import('@/features/oversight/overview.route'), handle: { crumb: 'Workspace overview' } },
                  {path:'projects',element:<LegacyWorkspaceRedirect/>},
                  { path: 'reviews', element: <WorkspaceReviewsScreen />, handle: WorkspaceReviewsHandle },
                  { path: 'approvals', element: <WorkspaceApprovalsScreen />, handle: WorkspaceApprovalsHandle },
                  { path: 'requirements', element: <WorkspaceRequirementsScreen />, handle: WorkspaceRequirementsHandle },
                  { path: 'releases', element: <WorkspaceReleasesScreen />, handle: WorkspaceReleasesHandle },
                  { path: 'inbox', element: <InboxScreen />, handle: InboxHandle },
                  { path: 'people', element: <WorkspacePeopleScreen />, handle: WorkspacePeopleScreen.handle },
                  { path: 'settings', element: <WorkspaceSettingsScreen />, handle: WorkspaceSettingsScreen.handle },
                  {
                    path: 'project/:proj_id',
                    lazy: () => import('@/shell/ProjectLayout'),
                    handle: { navMode: 'project' },
                    children: [
                      { index: true, element: <Navigate to="overview" replace /> },
                      { path: 'overview', element: <ProjectOverviewScreen />, handle: ProjectOverviewHandle },
                      { path: 'references', lazy: () => import('@/features/project-requirements/LegacyBriefRedirect'), handle: { crumb: 'Reference boards' } },
                      { path: 'proposal', lazy: () => import('@/features/planning/ProposalScreen'), handle: { crumb: 'Design proposal' } },
                      { path: 'brief', lazy: () => import('@/features/briefs/brief.route'), handle: { crumb: 'Project brief' } },
                      { path: 'deliverables', lazy: () => import('@/features/deliverables/deliverables.route'), handle: { crumb: 'Deliverables' } },
                      { path: 'deliverable/:submission_id', lazy: () => import('@/features/deliverables/deliverables.route'), handle: { crumb: 'Deliverable submission' } },
                      { path: 'designs', element: <DesignsScreen />, handle: DesignsHandle },
                      { path: 'design-plan', lazy: () => import('@/features/design-plan/DesignPlanScreen'), handle: { crumb: 'Design deliverables' } },
                      { path: 'reviews', element: <ProjectReviewsScreen />, handle: ProjectReviewsHandle },
                      { path: 'review/:review_id', lazy: () => import('@/features/reviews/review-detail.route') },
                      { path: 'review/:review_id/round/:round_number', lazy: () => import('@/features/reviews/review-detail.route') },
                      { path: 'approvals', element: <ProjectApprovalsScreen />, handle: ProjectApprovalsHandle },
                      { path: 'approval/:approval_id', lazy: () => import('@/features/approvals/approval-detail.route') },
                      { path: 'requirements/areas', lazy: () => import('@/features/project-requirements/LegacyBriefRedirect'), handle: { crumb: 'Spaces and zones' } },
                      { path: 'requirements', element: <ProjectRequirementsScreen />, handle: ProjectRequirementsHandle },
                      { path: 'requirement/:requirement_id', lazy: () => import('@/features/requirements/requirement-detail.route') },
                      { path: 'asset/:asset_id', lazy: () => import('@/features/design-workspace/route') },
                      { path: 'asset/:asset_id/v/:v_id', lazy: () => import('@/features/design-workspace/route') },
                      { path: 'asset/:asset_id/v/:v_id/file/:file_id', lazy: () => import('@/features/design-workspace/route') },
                      { path: 'delivery', lazy: () => import('@/features/releases/ProjectDeliveryScreen'), handle: { crumb: 'Delivery' } },
                      { path: 'releases', element: <ProjectReleasesScreen />, handle: ProjectReleasesHandle },
                      { path: 'release/:release_id', lazy: () => import('@/features/releases/release-detail.route') },
                      { path: 'people', element: <ProjectPeopleScreen />, handle: ProjectPeopleScreen.handle },
                    ],
                  },
                ],
              },
              { path: '*', lazy: () => import('@/shell/NotFound').then(({ NotFound }) => ({ Component: NotFound })) },
            ],
          },
        ],
      },
    ],
  },
]

export const router = createBrowserRouter([{ HydrateFallback: StartupLoader, children: routes }])
