import { ChevronLeft, Globe, Mail, PencilLine, Phone, Plus, Users } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { DropdownMenuItem, DropdownMenuPortal, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from '@/ui/dropdown-menu'
import { Avatar, MoreActions } from './controls'
import { enquirySourceLabels } from './enquiryFormQueries'
import { dateKey, formatEnquiryListValue, isOpen } from './enquiryPresentation'
import { stages, type Enquiry, type EnquiryValue, type Stage } from './queries'

const dragType = 'application/lign-enquiry'
const sourceIcons = { call: Phone, email: Mail, referral: Users, walk_in: Users, website: Globe, form: Globe } as const
const dayMs = 86400000

export function EnquiryMeta({ item, iconOnly = false }: { item: Enquiry; iconOnly?: boolean }) {
  const source = enquirySourceLabels[item.source]
  const Icon = sourceIcons[item.source as keyof typeof sourceIcons] ?? PencilLine
  return <>
    <strong className="crm-enquiry-title">{item.title}</strong>
    <small className="crm-enquiry-meta">
      <span>{item.name}{item.company && item.company !== item.name ? ' · ' + item.company : ''}</span>
      {source && <span className="crm-enquiry-source" title={source}>
        {!iconOnly && '·'} <Icon size={12} aria-hidden="true" />
        {iconOnly ? <span className="sr-only">{source}</span> : source}
      </span>}
    </small>
  </>
}

function compactValue({ amount, currency }: EnquiryValue) {
  const options: Intl.NumberFormatOptions = currency
    ? { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }
    : {}
  return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : undefined, {
    ...options, notation: 'compact', minimumFractionDigits: amount >= 1000 ? 1 : 0, maximumFractionDigits: 1,
  }).format(amount)
}

function FollowUp({ date }: { date: string }) {
  const overdue = (Date.parse(dateKey()) - Date.parse(date)) / dayMs
  const formatted = new Date(date + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '')
  return <time className="crm-board-follow-up" dateTime={date} data-state={overdue > 0 ? 'overdue' : overdue === 0 ? 'today' : 'future'}>
    {overdue > 0 ? overdue + 'd overdue' : overdue === 0 ? 'Today' : formatted}
  </time>
}

export function EnquiryProjectLink({ item, name }: { item: Enquiry; name?: string }) {
  if (!item.project_id || !item.project_workspace_id) return null
  return <Link className="auth-link" to={`/workspace/${item.project_workspace_id}/project/${item.project_id}/overview`}
    onClick={(event) => event.stopPropagation()}>{name ?? 'Project'} →</Link>
}

function BoardCardDetails({ item, projectName }: { item: Enquiry; projectName?: string }) {
  if (item.status === 'lost') return <div className="crm-board-details">
    <span>Lost{item.lost_reason && ' · ' + item.lost_reason}</span>
  </div>
  if (item.status === 'won') return <div className="crm-board-details">
    <span>Won{item.closed_at && ' ' + new Date(item.closed_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
    <EnquiryProjectLink item={item} name={projectName} />
  </div>
  if (item.estimated_value == null && !item.follow_up_on) return null
  return <div className="crm-board-details">
    <span className="crm-board-value">{formatEnquiryListValue(item.estimated_value, item.currency)}</span>
    {item.follow_up_on && <FollowUp date={item.follow_up_on} />}
  </div>
}

type Group = { status: Stage; rows: Enquiry[]; total: number; values?: EnquiryValue[] }

export function EnquiryBoard({ groups, showClosed, expandedClosed, toggleClosed, projects, highlighted, moving, create, open, move, logFollowUp }: {
  groups: Group[]; showClosed: boolean; expandedClosed: Stage[]; toggleClosed: (stage: Stage) => void
  projects?: Map<string, string>; highlighted?: string; moving: boolean
  create: () => void; open: (id: string) => void; move: (item: Enquiry, stage: Stage) => void; logFollowUp: (item: Enquiry) => void
}) {
  const [dragging, setDragging] = useState<string>()
  const [dropStage, setDropStage] = useState<Stage>()
  function stopDrag() { setDragging(undefined); setDropStage(undefined) }

  return <div className="crm-board" aria-label="Enquiries by stage" data-dragging={Boolean(dragging)}>
    {stages.map(([status, label]) => {
      const group = groups.find((entry) => entry.status === status)
      const closed = !isOpen(status)
      const collapsed = closed && !showClosed && !expandedClosed.includes(status)
      const totalValue = group?.values?.map(compactValue).join(' · ')
      return <section className="crm-board-column" key={status} data-stage={status} data-collapsed={collapsed} data-drop={dropStage === status}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes(dragType)) {
            event.preventDefault()
            event.dataTransfer.dropEffect = 'move'
            setDropStage(status)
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
          if (item) move(item, status)
        }}>
        {collapsed ? <button className="crm-board-collapsed" type="button" aria-label={`Expand ${label} (${group?.total ?? 0})`}
          aria-expanded="false" onClick={() => toggleClosed(status)}>
          <span className="crm-board-stage-dot" aria-hidden="true" /><span>{label}</span><small>{group?.total ?? 0}</small>
        </button> : <>
          <header className="crm-board-header">
            <h2><span className="crm-board-stage-dot" aria-hidden="true" />{label} <small>{group?.total ?? 0}</small></h2>
            {totalValue && <span className="crm-board-total" title={totalValue}>{totalValue}</span>}
            {status === 'new' && <button type="button" className="crm-icon-button" aria-label="New enquiry in board" onClick={create}><Plus size={16} /></button>}
            {closed && !showClosed && <button type="button" className="crm-icon-button" aria-label={`Collapse ${label}`}
              aria-expanded="true" onClick={() => toggleClosed(status)}><ChevronLeft size={16} /></button>}
          </header>
          <div className="crm-board-cards">
            {!group?.rows.length && <div className="crm-board-empty">No enquiries</div>}
            {group?.rows.map((item) => {
              const canMove = !item.converted_at && !moving
              const canLog = isOpen(item.status) && !moving
              const quiet = (item.status === 'contacted' || item.status === 'proposal_sent') &&
                Date.now() - Date.parse(item.last_follow_up_at ?? item.updated_at) >= 7 * dayMs
              return <article key={item.id} className="crm-board-card" data-dragging={dragging === item.id}
                data-new-enquiry={highlighted === item.id} draggable={canMove} onClick={() => open(item.id)}
                onDragStart={(event) => {
                  event.dataTransfer.setData(dragType, item.id)
                  event.dataTransfer.effectAllowed = 'move'
                  setDragging(item.id)
                }} onDragEnd={stopDrag}>
                <div className="crm-board-card-heading">
                  <button type="button" className="crm-row-name" aria-label={item.title}
                    onClick={(event) => { event.stopPropagation(); open(item.id) }}><EnquiryMeta item={item} iconOnly /></button>
                  {(canMove || canLog) && <div className="crm-board-card-menu" onClick={(event) => event.stopPropagation()}>
                    <MoreActions label={`Actions for ${item.title}`}>
                      {canMove && <DropdownMenuSub>
                        <DropdownMenuSubTrigger>Move to</DropdownMenuSubTrigger>
                        <DropdownMenuPortal>
                          <DropdownMenuSubContent className="lign-warm shell-menu crm-menu">
                            {stages.map(([next, title]) => <DropdownMenuItem key={next} disabled={next === item.status}
                              onSelect={() => move(item, next)}>{title}</DropdownMenuItem>)}
                          </DropdownMenuSubContent>
                        </DropdownMenuPortal>
                      </DropdownMenuSub>}
                      {canLog && <DropdownMenuItem onSelect={() => logFollowUp(item)}>Log follow-up</DropdownMenuItem>}
                    </MoreActions>
                  </div>}
                </div>
                <BoardCardDetails item={item} projectName={item.project_id ? projects?.get(item.project_id) : undefined} />
                <footer className="crm-board-card-footer">
                  {quiet && <span className="crm-board-quiet" title="Gone quiet"><span className="sr-only">Gone quiet</span></span>}
                  <span className="crm-board-assignee" title={item.assignee_name ?? 'Unassigned'}><Avatar name={item.assignee_name} /></span>
                </footer>
              </article>
            })}
          </div>
        </>}
      </section>
    })}
  </div>
}
