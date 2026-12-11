import { ChevronLeft, Folder, Globe, Mail, MessageCircle, PencilLine, Phone, Plus, Users } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { DropdownMenuItem, DropdownMenuPortal, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from '@/ui/dropdown-menu'
import { Avatar, MoreActions, ProjectStageIndicator } from './controls'
import { contactOutcomeLabel, enquiryContext, enquiryName, enquiryProjectDestination, enquiryStageAction, enquiryStageActionLabels, followUpDateLabel, followUpStatus, formatCompactEnquiryValue, formatEnquiryListValue, isOpen, stageFollowsProject } from './enquiryPresentation'
import { stages, type Enquiry, type EnquiryProjectSummary, type EnquiryValue, type Stage } from './queries'

const dragType = 'application/lign-enquiry'
export const sourceIcons = { call: Phone, email: Mail, whatsapp: MessageCircle, referral: Users, walk_in: Users, website: Globe, form: Globe, other: PencilLine } as const
const dayMs = 86400000

export function EnquiryMeta({ item, discipline, title }: { item: Enquiry; discipline?: string; title?: string }) {
  const name = enquiryName(item)
  const context = enquiryContext(item, discipline)
  return <>
    <strong className="crm-enquiry-title" title={title ?? name}>{name}</strong>
    {context && <small className="crm-enquiry-meta" title={context}>{context}</small>}
  </>
}

function FollowUp({ date, today }: { date: string; today: string }) {
  const status = followUpStatus(date, today)
  const days = (Date.parse(today) - Date.parse(date)) / dayMs
  return <time className="crm-board-follow-up" dateTime={date} data-state={status === 'due_today' ? 'today' : status}>
    {status === 'overdue' ? days + 'd overdue' : status === 'due_today' ? 'Today' : followUpDateLabel(date)}
  </time>
}

export function EnquiryProjectLink({ item, project, compact }: { item: Enquiry; project?: EnquiryProjectSummary; compact?: boolean }) {
  const destination = enquiryProjectDestination(item, project?.hasProposal)
  if (!destination) return null
  const openStage = destination.step !== 'overview'
  const tooltip = [project?.name, openStage ? 'Stage follows the project' : undefined].filter(Boolean).join(' · ')
  if (compact) return <Link className="crm-list-project-link" to={destination.path} title={tooltip || destination.label}
    onClick={(event) => event.stopPropagation()}>
    <Folder size={12} aria-hidden="true" />
    <span>{destination.step === 'brief' ? 'Brief in progress' : project?.name ?? 'Project'}</span>
    <span aria-hidden="true">→</span>
  </Link>
  return <Link className={openStage ? 'crm-project-chip' : 'auth-link crm-enquiry-project-link'} to={destination.path}
    title={openStage ? destination.label : project?.name} aria-label={openStage ? destination.label : undefined}
    onClick={(event) => event.stopPropagation()}>
    {openStage ? <><Folder size={13} aria-hidden="true" />{destination.label}</>
      : (project?.name ?? 'Open project') + ' →'}
  </Link>
}

function BoardCardDetails({ item, today, project, quiet }: { item: Enquiry; today: string; project?: EnquiryProjectSummary; quiet: boolean }) {
  const value = formatEnquiryListValue(item.estimated_value, item.currency)
  return <>
    <div className="crm-board-details">
      <div className="crm-board-card-status">
        {quiet && <span className="crm-board-quiet" title="Gone quiet"><span className="sr-only">Gone quiet</span></span>}
        {item.status === 'lost' ? <span title={item.lost_reason ?? undefined}>Lost{item.lost_reason && ' · ' + item.lost_reason}</span>
          : item.status === 'won' ? <span>Won{item.closed_at && ' ' + new Date(item.closed_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
          : <>
            {value && <span className="crm-board-value" title={value}>{value}</span>}
            {item.follow_up_on && <FollowUp date={item.follow_up_on} today={today} />}
          </>}
      </div>
      <span className="crm-board-assignee" title={item.assignee_name ?? 'Unassigned'}><Avatar name={item.assignee_name} /></span>
    </div>
    {isOpen(item.status) && <div className="crm-board-contact-summary">
      {item.follow_up_on && item.next_follow_up_action && <span>{item.next_follow_up_action}</span>}
      {item.last_contact_outcome && <small className="crm-muted">{contactOutcomeLabel(item.last_contact_outcome)}</small>}
      {!item.follow_up_on && <small className="crm-muted">No follow-up planned</small>}
    </div>}
    <EnquiryProjectLink item={item} project={project} />
  </>
}

type Group = { status: Stage; rows: Enquiry[]; total: number; values?: EnquiryValue[] }

export function EnquiryBoard({ projectTypes, groups, today, showClosed, expandedClosed, toggleClosed, canStartBrief, projects, highlighted, moving, create, open, move, reopen, logContact }: {
  projectTypes: Map<string, string>
  groups: Group[]; today: string; showClosed: boolean; expandedClosed: Stage[]; toggleClosed: (stage: Stage) => void
  canStartBrief: boolean; projects?: Map<string, EnquiryProjectSummary>; highlighted?: string; moving: boolean
  create: () => void; open: (id: string) => void; move: (item: Enquiry, stage: Stage) => void; reopen: (item: Enquiry) => void; logContact: (item: Enquiry) => void
}) {
  const [dragging, setDragging] = useState<string>()
  const [dropStage, setDropStage] = useState<Stage>()
  const draggedItem = dragging ? groups.flatMap(({ rows }) => rows).find(({ id }) => id === dragging) : undefined
  function stopDrag() { setDragging(undefined); setDropStage(undefined) }

  return <div className="crm-board" aria-label="Enquiries by stage" data-show-closed={showClosed} data-dragging={Boolean(dragging)}>
    {stages.map(([status, label]) => {
      const group = groups.find((entry) => entry.status === status)
      const closed = !isOpen(status)
      const collapsed = closed && !showClosed && !expandedClosed.includes(status)
      const totalValue = group?.values?.map(formatCompactEnquiryValue).join(' · ')
      const action = draggedItem && enquiryStageAction(draggedItem, status, canStartBrief)
      return <section className="crm-board-column" key={status} data-stage={status} data-collapsed={collapsed}
        data-drop-allowed={Boolean(action)} data-drop={Boolean(action && dropStage === status)}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes(dragType)) {
            event.dataTransfer.dropEffect = action ? 'move' : 'none'
            if (action) event.preventDefault()
            setDropStage(action ? status : undefined)
          }
        }}
        onDragLeave={(event) => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
            setDropStage((current) => current === status ? undefined : current)
          }
        }}
        onDrop={(event) => {
          const id = event.dataTransfer.getData(dragType)
          if (!id) return
          event.preventDefault()
          const item = groups.flatMap((entry) => entry.rows).find((entry) => entry.id === id)
          stopDrag()
          if (item && enquiryStageAction(item, status, canStartBrief)) move(item, status)
        }}>
        {collapsed ? <button className="crm-board-collapsed" type="button" aria-label={`Expand ${label} (${group?.total ?? 0})`}
          aria-expanded="false" onClick={() => toggleClosed(status)}>
          <span className="crm-board-stage-dot" aria-hidden="true" /><span>{label}</span><small>{group?.total ?? 0}</small>
          {action && <span className="sr-only">{enquiryStageActionLabels[action]}</span>}
        </button> : <>
          <header className="crm-board-header">
            <h2><span className="crm-board-stage-dot" aria-hidden="true" />{label} <small>{group?.total ?? 0}</small></h2>
            {totalValue && <span className="crm-board-total" title={totalValue}>{totalValue}</span>}
            {status === 'new' && <button type="button" className="crm-icon-button" aria-label="New enquiry in board" onClick={create}><Plus size={16} /></button>}
            {closed && !showClosed && <button type="button" className="crm-icon-button" aria-label={`Collapse ${label}`}
              aria-expanded="true" onClick={() => toggleClosed(status)}><ChevronLeft size={16} /></button>}
          </header>
          {action && <p className="crm-board-drop-hint">{enquiryStageActionLabels[action]}</p>}
          {draggedItem && status === 'proposal_sent' && <p className="crm-board-drop-hint">Send from the project</p>}
          <div className="crm-board-cards">
            {!group?.rows.length && <div className="crm-board-empty">No enquiries</div>}
            {group?.rows.map((item) => {
              const canReopen = (item.status === 'lost' || item.status === 'won' && !item.converted_at) && !moving
              const linked = stageFollowsProject(item)
              const project = item.project_id ? projects?.get(item.project_id) : undefined
              const destination = enquiryProjectDestination(item, project?.hasProposal)
              const availableMoves = stages.filter(([target]) => enquiryStageAction(item, target, canStartBrief))
              const canMove = !linked && availableMoves.length > 0 && !moving
              const canLog = isOpen(item.status) && !moving
              const quiet = (item.status === 'contacted' || item.status === 'scoping' || item.status === 'proposal_sent') &&
                Date.now() - Date.parse(item.last_follow_up_at ?? item.updated_at) >= 7 * dayMs
              return <article key={item.id} className="crm-board-card" data-dragging={dragging === item.id}
                data-new-enquiry={highlighted === item.id} draggable={canMove} onClick={() => open(item.id)}
                onDragStart={(event) => {
                  if (!canMove) { event.preventDefault(); return }
                  event.dataTransfer.setData(dragType, item.id)
                  event.dataTransfer.effectAllowed = 'move'
                  setDragging(item.id)
                }} onDragEnd={stopDrag}>
                <div className="crm-board-card-heading">
                  <button type="button" className="crm-row-name" aria-label={enquiryName(item)} aria-description={enquiryContext(item, projectTypes.get(item.project_type ?? ''))}
                    onClick={(event) => { event.stopPropagation(); open(item.id) }}><EnquiryMeta item={item} discipline={projectTypes.get(item.project_type ?? '')} /></button>
                  {linked && <ProjectStageIndicator />}
                  {item.stage_review_reason && <span className="crm-source" title={item.stage_review_reason}>Needs review</span>}
                  {(canMove || canLog || canReopen || destination) && <div className="crm-board-card-menu" onClick={(event) => event.stopPropagation()}>
                    <MoreActions label={`Actions for ${enquiryName(item)}`}>
                      {destination && <DropdownMenuItem asChild><Link to={destination.path}>{destination.label}</Link></DropdownMenuItem>}
                      {linked && <DropdownMenuItem disabled>Move to · Stage follows project</DropdownMenuItem>}
                      {canMove && <DropdownMenuSub>
                        <DropdownMenuSubTrigger>Move to</DropdownMenuSubTrigger>
                        <DropdownMenuPortal>
                          <DropdownMenuSubContent className="lign-warm shell-menu crm-menu">
                            {availableMoves.map(([next, title]) => <DropdownMenuItem key={next}
                              onSelect={() => move(item, next)}>{title}</DropdownMenuItem>)}
                          </DropdownMenuSubContent>
                        </DropdownMenuPortal>
                      </DropdownMenuSub>}
                      {canReopen && <DropdownMenuItem onSelect={() => reopen(item)}>Reopen</DropdownMenuItem>}
                      {canLog && <DropdownMenuItem onSelect={() => logContact(item)}>Log contact</DropdownMenuItem>}
                      {linked && <DropdownMenuItem disabled={moving} onSelect={() => move(item, 'lost')}>Mark as lost</DropdownMenuItem>}
                    </MoreActions>
                  </div>}
                </div>
                <BoardCardDetails item={item} today={today} quiet={quiet} project={project} />
              </article>
            })}
          </div>
        </>}
      </section>
    })}
  </div>
}
