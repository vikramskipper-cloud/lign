import { useContext, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation } from 'react-router'
import { Check, Lock, MessageCircle, MoreHorizontal } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogBody,
  DialogHeader,
  DialogCloseFooter,
} from '@/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/ui/dropdown-menu'
import type { CapabilityKey } from '@/types/capabilities'
import type { ProjectPageContext, ProjectStatusAction } from './projectPageContext'
import { chatPath, useCanOpenInternalChat } from '@/features/messages/chatQueries'
import { MobileProjectNavigation } from '@/shell/ShellNavigation'
import { briefUrl } from '@/features/project-requirements/model'
import { studioLogo, useProjectStudioBrand } from '@/features/organization/preferences'
import { isProjectDelivered, stageState, projectStatusLabels } from './projectOverviewModel'
export const projectNavGroups: {
  key: string
  label: string
  items: {
    path: string
    label: string
    cap: CapabilityKey
    aliases?: string[]
    gate?: 'brief' | 'design'
  }[]
}[] = [
  {
    key: 'overview',
    label: 'Overview',
    items: [{ path: 'overview', label: 'Overview', cap: 'project.view' }],
  },
  {
    key: 'brief',
    label: 'Brief',
    items: [
      {
        path: 'brief',
        label: 'Brief',
        cap: 'project.view',
        aliases: ['requirements', 'requirement', 'references'],
      },
    ],
  },
  {
    key: 'proposal',
    label: 'Proposal',
    items: [
      {
        path: 'proposal',
        label: 'Proposal',
        cap: 'project.view',
        gate: 'brief',
      },
    ],
  },
  {
    key: 'design',
    label: 'Design',
    items: [
      {
        path: 'designs',
        label: 'Design assets',
        cap: 'asset.view',
        aliases: ['asset'],
        gate: 'design',
      },
      {
        path: 'design-plan',
        label: 'Design deliverables',
        cap: 'project.view',
        gate: 'design',
      },
      {
        path: 'deliverables',
        label: 'Consultant submissions',
        cap: 'project.view',
        aliases: ['deliverable'],
        gate: 'design',
      },
    ],
  },
  {
    key: 'delivery',
    label: 'Delivery',
    items: [
      {
        path: 'delivery',
        label: 'Drawings & packages',
        cap: 'release.view',
        aliases: ['releases', 'release'],
        gate: 'design',
      },
      {
        path: 'reviews',
        label: 'Reviews',
        cap: 'review.view',
        aliases: ['review'],
        gate: 'design',
      },
      {
        path: 'approvals',
        label: 'Approvals',
        cap: 'approval.view',
        aliases: ['approval'],
        gate: 'design',
      },
    ],
  },
  {
    key: 'team',
    label: 'Team',
    items: [{ path: 'people', label: 'Team', cap: 'project.view' }],
  },
]
export function ProjectHeader({
  context,
  onStatus,
  projectsPath,
}: {
  context: ProjectPageContext
  projectsPath: string
  onStatus: (status: ProjectStatusAction) => void
}) {
  const {
      project: p,
      workspace,
      caps,
      journey,
      milestones,
      openEdit,
      openInvite,
      canInvite,
    } = context,
    { pathname } = useLocation(),
    base = `/workspace/${p.workspace_id}/project/${p.id}/`,
    part = pathname.startsWith(`/projects/${p.id}/`)
      ? pathname.slice(`/projects/${p.id}/`.length)
      : pathname.slice(base.length),
    returnFocus = useRef<HTMLAnchorElement | null>(null),
    [locked, setLocked] = useState<'brief' | 'design' | 'checking' | null>(null)
  const mobile = useContext(MobileProjectNavigation)
  const brand = useProjectStudioBrand(projectsPath === '/shared-projects' ? p.id : undefined)
  const logo = studioLogo(brand.data?.logoPath)
  const chat = useCanOpenInternalChat(p.workspace_id, p.id)
  const groups = projectNavGroups
    .map((g) => ({ ...g, items: g.items.filter((i) => caps[i.cap]) }))
    .filter((g) => g.items.length)
  const match = groups
      .flatMap((g) => g.items.map((item) => ({ group: g.key, item })))
      .sort((a, b) => b.item.path.length - a.item.path.length)
      .find((x) =>
        [x.item.path, ...(x.item.aliases ?? [])].some(
          (path) => part === path || part.startsWith(path + '/'),
        ),
      ),
    active = groups.find((g) => g.key === match?.group) ?? groups[0]
  const gate = (type?: 'brief' | 'design') =>
    !type
      ? null
      : !journey
        ? 'checking'
        : !journey.briefReady
          ? 'brief'
          : type === 'design' && !journey.designReady
            ? 'design'
            : null
  const lockText = (lock: ReturnType<typeof gate>) =>
    lock === 'checking'
      ? 'Checking project readiness'
      : lock === 'design'
        ? 'Unlocks when the proposal is accepted'
        : 'Unlocks when the brief is agreed'
  const tabs = (
    items: {
      key: string
      label: string
      path: string
      gate?: 'brief' | 'design'
    }[],
    selected: string,
    label: string,
    inDrawer = false,
  ) => (
    <nav
      className={
        label === 'Project sections' ? 'project-tabs' : 'project-subtabs'
      }
      aria-label={label}
    >
      {items.map((item) => {
        const blocked = gate(item.gate)
        return (
          <Link
            key={item.key}
            to={item.path === 'brief' ? briefUrl(p.id) : base + item.path}
            aria-current={selected === item.key ? 'page' : undefined}
            className={blocked ? 'is-locked' : ''}
            title={blocked ? lockText(blocked) : undefined}
            onClick={(event) => {
              if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
              if (inDrawer) mobile?.close()
              if (blocked) {
                event.preventDefault()
                if (!inDrawer) returnFocus.current = event.currentTarget
                setLocked(blocked)
              }
            }}
          >
            {item.label}
            {blocked && <Lock size={12} aria-hidden="true" />}
          </Link>
        )
      })}
    </nav>
  )
  const archived = p.status === 'archived' || Boolean(p.archived_at)
  const evidence = milestones.data
  const tally = evidence?.planTally
  const scoped = evidence && evidence.mode !== 'legacy'
  const stages = stageState(
    journey,
    Boolean(evidence?.designApproved),
    isProjectDelivered(p.status, evidence),
  )
  const visibleStages = evidence?.deliveryVisible === false ? stages.slice(0, -1) : stages
  const mainTabs = groups.map((g) => ({ key: g.key, label: g.label, path: g.items[0].path, gate: g.items[0].gate }))
  const subTabs = active && active.key !== 'brief' && active.items.length > 1
    ? active.items.map((i) => ({ key: i.path, label: i.label, path: i.path, gate: i.gate })) : []
  const viewer = part.startsWith('asset/')
  return (
    <>
    <header className="project-header">
      <div className="project-header-inner">
        <nav aria-label="Breadcrumb" className="project-breadcrumb">
          <Link to={projectsPath}>{projectsPath === '/shared-projects' ? 'Shared projects' : 'Projects'}</Link>
          <span aria-hidden="true">/</span>
          <span>{p.name}</span>
        </nav>
        <div className="project-title-row">
          <div className="project-title">
            {logo && <img className="project-studio-logo" src={logo} alt={brand.data?.name ?? ''} width={40} height={40} />}
            <h1>{p.name}</h1>
            {p.code && <span className="project-code">{p.code}</span>}
            <span className={'project-status status-' + p.status}>
              {scoped && p.status === 'closed' ? 'Closed' : projectStatusLabels[p.status] ?? 'Project'}
            </span>
          </div>
          <div className="project-header-actions">
            {chat.data && (
              <Link className="project-secondary" to={chatPath(workspace?.organization_id, { workspace_id: p.workspace_id, project_id: p.id })}>
                <MessageCircle size={16} aria-hidden="true" /> Chat
              </Link>
            )}
            {canInvite && !archived && (
              <button
                id="project-invite-trigger"
                className="project-secondary"
                onClick={openInvite}
              >
                Invite client
              </button>
            )}
            {!archived && (caps['project.edit'] || caps['project.archive']) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    id="project-actions-trigger"
                    className="project-icon"
                    aria-label="Project actions"
                  >
                    <MoreHorizontal size={20} />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  className="lign-warm management-popover project-menu"
                >
                  {caps['project.edit'] && (
                    <>
                      <DropdownMenuItem onSelect={openEdit}>
                        Edit details
                      </DropdownMenuItem>
                      {p.status === 'on_hold' ? (
                        <DropdownMenuItem onSelect={() => onStatus('active')}>
                          Resume project
                        </DropdownMenuItem>
                      ) : (
                        p.status !== 'closed' && (
                          <DropdownMenuItem
                            onSelect={() => onStatus('on_hold')}
                          >
                            Put on hold
                          </DropdownMenuItem>
                        )
                      )}
                      {p.status === 'closed' ? (
                        <DropdownMenuItem onSelect={() => onStatus('reopen')}>
                          Reopen project
                        </DropdownMenuItem>
                      ) : (
                        <DropdownMenuItem onSelect={() => onStatus('closed')}>
                          {scoped ? 'Close project' : 'Mark complete'}
                        </DropdownMenuItem>
                      )}
                    </>
                  )}
                  {caps['project.archive'] && (
                    <DropdownMenuItem onSelect={() => onStatus('archived')}>
                      Archive
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
        <ol className="project-stage-tracker" aria-label="Project stages">
          {visibleStages.map((stage, i) => (
            <li
              key={stage.label}
              className={'stage-' + stage.state}
              aria-current={stage.state === 'current' ? 'step' : undefined}
              title={
                stage.state === 'partial'
                  ? 'Accepted requirements are activated; the full brief is not yet agreed.'
                  : undefined
              }
            >
              <span className="project-stage-circle" aria-hidden="true">
                {stage.state === 'done' ? <Check size={14} /> : i + 1}
              </span>
              <span>
                {stage.label}
                {stage.state === 'partial' && <small>Partial scope</small>}
                {i === 2 && tally && (
                  <small className="project-stage-tally">{tally.signedOff} of {tally.total} signed off</small>
                )}
                {i === 3 && tally && evidence?.issued != null && (
                  <small className="project-stage-tally">{evidence.issued} of {tally.total} issued</small>
                )}
              </span>
            </li>
          ))}
        </ol>
        {journey?.briefFullyAgreed === false && journey.briefReady && (
          <p className="project-scope-note">
            Progress applies to activated, agreed scope. The full brief is not
            yet agreed.
          </p>
        )}
        {context.summary.data && !context.summary.data.internal && (
          <p className="project-scope-note">
            Design progress reflects the versions shared with you.
          </p>
        )}
      </div>
    </header>
    {!viewer && <div className="project-sticky-nav">
      {tabs(mainTabs, active?.key ?? 'overview', 'Project sections')}
      {subTabs.length > 0 && tabs(subTabs, match?.item.path ?? subTabs[0].path, 'Project pages')}
    </div>}
    {mobile?.target && createPortal(
      <>
        <div className="shell-menu-label">Project sections</div>
        {tabs(mainTabs, active?.key ?? 'overview', 'Project sections', true)}
        {subTabs.length > 0 && tabs(subTabs, match?.item.path ?? subTabs[0].path, 'Project pages', true)}
      </>, mobile.target)}
      <Dialog
        open={Boolean(locked)}
        onOpenChange={(open) => {
          if (!open) setLocked(null)
        }}
      >
        <DialogContent
          size="md"
          className="lign-warm project-dialog"
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            const trigger = returnFocus.current ?? document.querySelector<HTMLButtonElement>('.app-nav-toggle')
            trigger?.focus()
            returnFocus.current = null
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {locked === 'design'
                ? 'Accept the proposal first'
                : locked === 'checking'
                  ? 'Checking project readiness'
                  : 'Agree the brief first'}
            </DialogTitle>
            <DialogDescription>
              {locked === 'design'
                ? 'Detailed design and delivery unlock after the assigned client accepts an internally reviewed proposal.'
                : locked === 'checking'
                  ? 'Project readiness is still loading. Try this tab again in a moment.'
                  : 'Agree the brief, or activate accepted requirements for a scoped proposal, before continuing.'}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            {locked !== 'checking' && (
              <Link
                className="project-primary"
                to={base + (locked === 'design' ? 'proposal' : 'brief')}
                onClick={() => setLocked(null)}
              >
                {locked === 'design' ? 'Open proposal' : 'Open brief'}
              </Link>
            )}
          </DialogBody>
          <DialogCloseFooter />
        </DialogContent>
      </Dialog>
    </>
  )
}
