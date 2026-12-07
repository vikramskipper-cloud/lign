import type { AttentionItem, OverviewHub } from './hub'
export type HomeTask = AttentionItem & {
  projectName: string
  projectId?: string
  workspaceName?: string
  typeLabel?: string
  verb?: string
}
export type HomeTab = 'mine' | 'waiting' | 'missing'
export const homeTabs = [
  { id: 'mine', label: 'Needs you', empty: "You're all caught up." },
  {
    id: 'waiting',
    label: 'Waiting on others',
    empty: 'Nothing is waiting on approvers.',
  },
  {
    id: 'missing',
    label: 'Missing team',
    empty: 'Every project has its team and reviewers.',
  },
] as const
export function homeQueues(
  data: OverviewHub,
  assignedReviews: string[],
  assignmentsKnown: boolean,
) {
  const assigned = new Set(assignedReviews),
    missing: HomeTask[] = [],
    all: HomeTask[] = []
  for (const p of data.projects) {
    if (p.summary.lead === 'Not assigned')
      missing.push({
        id: 'lead-' + p.id,
        kind: 'brief',
        title: 'Assign a project lead',
        to: `/workspace/${p.workspaceId}/project/${p.id}/people`,
        responsible: 'Project leadership',
        canAct: false,
        audience: 'team',
        since: '',
        dueAt: null,
        projectName: p.name,
        projectId: p.id,
        workspaceName: p.workspaceName,
        typeLabel: 'Project team',
        verb: 'Assign lead',
      })
    for (const a of p.summary.actions) {
      const item = { ...a, projectId: p.id, projectName: p.name, workspaceName: p.workspaceName }
      if (
        a.kind === 'review' &&
        assignmentsKnown &&
        !assigned.has(a.id.replace(/^review-/, ''))
      )
        missing.push({
          ...item,
          title: 'Assign reviewers',
          typeLabel: 'Review team',
          verb: 'Add reviewers',
        })
      else all.push(item)
    }
  }
  all.push(
    ...data.library.map((a) => ({ ...a, projectName: 'Organisation library' })),
  )
  return {
    mine: all.filter((a) => a.canAct),
    waiting: all.filter((a) => !a.canAct),
    missing,
  }
}
export function greeting(hour: number) {
  return hour < 12
    ? 'Good morning'
    : hour < 18
      ? 'Good afternoon'
      : 'Good evening'
}
export function homeSummary(mine: number, waiting: number) {
  return `${mine === 0 ? "You're all caught up." : `${mine} ${mine === 1 ? 'decision needs' : 'decisions need'} you.`} ${waiting === 0 ? 'Nothing is waiting on anyone else.' : `${waiting} waiting on others.`}`
}
export function waitingAge(since: string, now: number) {
  const minutes = Math.max(
    0,
    Math.floor((now - new Date(since).getTime()) / 60_000),
  )
  if (minutes < 1) return 'Waiting just now'
  const [value, unit] =
    minutes < 60
      ? [minutes, 'minute']
      : minutes < 1440
        ? [Math.floor(minutes / 60), 'hour']
        : [Math.floor(minutes / 1440), 'day']
  return `Waiting ${value} ${unit}${value === 1 ? '' : 's'}`
}
