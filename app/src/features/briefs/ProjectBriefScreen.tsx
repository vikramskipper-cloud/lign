import { useConfirm } from '@/ui/dialog'
import { useNavigationConfirm } from '@/ui/use-navigation-confirm'
import * as React from 'react'
import {
  Link,
  useNavigate,
  useBlocker,
  useParams,
  useSearchParams,
} from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { humanizeError } from '@/features/shared/errors'
import { invalidateRequirementsLists } from '@/features/shared/invalidate'
import { FullPageLoader } from '@/ui/full-page-loader'
import { Button } from '@/ui/button'
import { Badge } from '@/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogBody,
  DialogFooter,
  DialogHeader,
} from '@/ui/dialog'
import { Check, Circle, ChevronDown } from 'lucide-react'
import { BriefQuestion } from './BriefQuestion'
import { BriefEnquiryContext } from './BriefEnquiryContext'
import { useMyOrganizations } from '@/shell/orgQueries'
import {
  briefUrl,
  requirementsUrl,
  splitRequirementCheck,
} from '@/features/project-requirements/model'
import {
  useSpaceRequirements,
  useRequirementMetadata,
} from '@/features/project-requirements/queries'
import { BriefAskDialog, BriefOpenQuestions } from './BriefOpenQuestions'
import {
  questionSections,
  questionProgress,
  sectionForQuestion,
  clarificationThreads,
  encodeBriefNote,
} from './briefPageModel'
import { useProjectPage } from '@/features/projects/projectPageContext'
import { BriefRequirementExamples } from './BriefRequirementExamples'
import BriefRequirementList from './BriefRequirementList'
import './brief-page.css'
import { relative } from '@/lib/formatDate'
import { useOrganizationDesignProfile } from '@/features/organization/designProfile'
import { useStudioPreferences } from '@/features/organization/preferences'
import {
  useProjectBrief,
  useBriefProposalAccess,
  useBriefReadiness,
  type ProjectBriefData,
  type BriefFile,
} from './queries'
import {
  BRIEF_TEMPLATES,
  setBriefTemplate,
  CORE_FIELDS,
  newBriefDocument,
  newBriefItem,
  type BriefDocument,
  type BriefItem,
  type BriefField,
} from './model'

import BriefAgreementStatus from './BriefAgreementStatus'
import { type AgreementAction } from './agreementStatus'

import BriefReviewPackage, { useBriefDirection } from './BriefReviewPackage'
import BriefRevisionComparison from './BriefRevisionComparison'
import BriefReconciliation from './BriefReconciliation'
import { useBriefRequirementChanges } from './reconciliationQueries'
import BriefFeedbackTracker from './BriefFeedbackTracker'
import BriefItemAgreements from './BriefItemAgreements'
import { withCurrentAreaLabels } from './reviewModel'
import { useProjectAreas } from '@/features/areas/queries'
import { briefReadiness, type ReadinessTarget } from './readiness'

const BriefInlineReferences = React.lazy(
  () => import('./BriefInlineReferences'),
)

const panel =
  'space-y-4 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-5'
const help = 'text-xs leading-relaxed text-[var(--color-text-muted)]'

function TextField({
  id,
  label,
  value,
  onChange,
  hint,
  disabled,
  rows = 3,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  hint?: string
  disabled?: boolean
  rows?: number
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      {hint && (
        <p id={`${id}-help`} className={help}>
          {hint}
        </p>
      )}
      <textarea
        id={id}
        aria-describedby={hint ? `${id}-help` : undefined}
        className="auth-field min-h-20 resize-y"
        rows={rows}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  )
}
function ReferenceDownload({ file }: { file: BriefFile }) {
  const [pending, setPending] = React.useState(false)
  return (
    <button
      type="button"
      className="auth-link break-all text-left text-sm"
      disabled={pending}
      onClick={async () => {
        setPending(true)
        const { data, error } = await supabase.storage
          .from('brief-references')
          .createSignedUrl(file.storage_path, 60, { download: file.name })
        setPending(false)
        if (error) {
          toast.error(humanizeError(error))
          return
        }
        window.location.assign(data.signedUrl)
      }}
    >
      {pending ? 'Preparing download…' : file.name}{' '}
      <span className={help}>({Math.ceil(file.size_bytes / 1024)} KB)</span>
    </button>
  )
}

export function ProjectBriefScreen() {
  const { ws_id: routeWorkspaceId, proj_id: projectId } = useParams<{
    ws_id: string
    proj_id: string
  }>()
  const projectContext = useProjectPage()
  const org = projectContext.caps['project.manage_access'] ? projectContext.workspace?.organization_id : undefined
  const studio = useStudioPreferences(org)
  const design = useOrganizationDesignProfile(org)
  const workspaceId = routeWorkspaceId ?? projectContext.project.workspace_id
  const query = useProjectBrief(projectId)
  if (query.isLoading) return <FullPageLoader label="Loading project brief" />
  if (!query.data || query.isError || !projectId || !workspaceId)
    return (
      <div className="p-6">
        <h1 className="text-xl font-semibold">Brief unavailable</h1>
        <p role="alert" className="mt-2 text-sm">
          You need access to this project to view its brief.
        </p>
        <Button
          className="mt-3"
          variant="secondary"
          onClick={() => void query.refetch()}
        >
          Try again
        </Button>
      </div>
    )
  if (!query.data.brief && !query.data.canManage)
    return (
      <div className="p-6">
        <h2 className="text-xl font-semibold">The brief is being prepared</h2>
        <p className="mt-2 text-sm">
          Project leadership will start the brief and assign a client or project
          approver to complete it.
        </p>
      </div>
    )
  return (
    <BriefEditor
      key={projectId}
      data={query.data}
      workspaceId={workspaceId}
      projectId={projectId}
      templates={studio.data?.questions}
      customDisciplines={design.data?.customDisciplines}
    />
  )
}

function BriefEditor({
  data,
  workspaceId,
  projectId,
  templates,
  customDisciplines = [],
}: {
  data: ProjectBriefData
  workspaceId: string
  projectId: string
  templates?: Record<string, Omit<BriefField, 'answer'>[]>
  customDisciplines?: { id: string; label: string; description: string }[]
}) {
  const confirmAction = useConfirm()

  const [params, setParams] = useSearchParams()
  const qc = useQueryClient()
  const [document, setDocument] = React.useState<BriefDocument>(
    () =>
      data.brief?.document ?? newBriefDocument(data.organizationDisciplines, templates),
  )
  const [respondent, setRespondent] = React.useState(
    data.brief?.respondent_participant_id ?? '',
  )
  const [loadedVersion, setLoadedVersion] = React.useState(
    data.brief?.edit_version ?? 0,
  )
  const [dirty, setDirty] = React.useState(false)
  const tab = 'agreement'
  const changeTab = (section: string) =>
    goSection(
      section === 'brief'
        ? 'goals'
        : section === 'agreement'
          ? 'agreement'
          : section,
    )
  const [historyId, setHistoryId] = React.useState(() =>
    data.revisions.some((r) => r.id === params.get('revision'))
      ? params.get('revision')!
      : '',
  )
  const [error, setError] = React.useState<string | null>(null)
  const [reviewOpen, setReviewOpen] = React.useState(false)
  const [customising, setCustomising] = React.useState(false)
  const [scopesOpen, setScopesOpen] = React.useState(false)
  const scopesId = React.useId()
  const [activeSection, setActiveSection] = React.useState('goals')
  const [askId, setAskId] = React.useState<string | null>(null)
  const [referencesOpen, setReferencesOpen] = React.useState(false)
  const [referenceDirty, setReferenceDirty] = React.useState(false)
  const [sendOpen, setSendOpen] = React.useState(false)
  const [sendMessage, setSendMessage] = React.useState('')
  const [saving, setSaving] = React.useState(false)
  const [saveFailed, setSaveFailed] = React.useState(false)
  const editGeneration = React.useRef(0)
  const versionRef = React.useRef(data.brief?.edit_version ?? 0)
  const latest = React.useRef({ document, respondent })
  latest.current = { document, respondent }
  const projectContext = useProjectPage()
  const studioMember = useMyOrganizations().data?.some(({ id }) => id === projectContext.workspace?.organization_id)
  const navigate = useNavigate()
  const operationalRequirements = useSpaceRequirements(
    projectId,
    'all',
    Boolean(projectContext.caps['requirement.view']),
  )
  const operationalMetadata = useRequirementMetadata(
    projectId,
    operationalRequirements.data,
  )
  const activeChecksReady =
    operationalRequirements.isSuccess &&
    operationalMetadata.isSuccess &&
    operationalRequirements.data
      .filter((r) => r.status === 'active')
      .every((r) =>
        Boolean(
          operationalMetadata.data[r.id] &&
          splitRequirementCheck(operationalMetadata.data[r.id].description)
            .check,
        ),
      )
  const goSection = (id: string) => {
    if (id === 'references') setReferencesOpen(true)
    if (id === 'agreement') setReviewOpen(true)
    requestAnimationFrame(() =>
      window.document
        .getElementById('brief-section-' + id)
        ?.scrollIntoView({ block: 'start', behavior: 'smooth' }),
    )
  }
  React.useEffect(() => {
    const id =
      params.get('step') === 'brief'
        ? 'goals'
        : (params.get('step') ?? window.location.hash.replace('#', ''))
    if (id) goSection(id)
  }, [])
  React.useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
        if (visible[0])
          setActiveSection(visible[0].target.id.replace('brief-section-', ''))
      },
      { rootMargin: '-90px 0px -55% 0px', threshold: 0 },
    )
    window.document
      .querySelectorAll('[data-brief-section]')
      .forEach((el) => observer.observe(el))
    return () => observer.disconnect()
  }, [customising, historyId])
  const [decisionComment, setDecisionComment] = React.useState('')
  const [confirmedRevision, setConfirmedRevision] = React.useState('')
  const [uploading, setUploading] = React.useState(false)
  const [areaDraftDirty] = React.useState(false)
  const [readinessFocus, setReadinessFocus] = React.useState<{
    target: ReadinessTarget
    nonce: number
  } | null>(null)
  const saveInFlight = React.useRef(false)
  const currentVersion = data.brief?.edit_version ?? 0
  const confirmationId = data.brief?.current_revision_id ?? ''
  const confirmed =
    confirmedRevision !== '' && confirmedRevision === confirmationId
  React.useEffect(() => {
    setConfirmedRevision('')
    setDecisionComment('')
  }, [confirmationId])
  React.useEffect(() => {
    if (!dirty && !saveInFlight.current) {
      versionRef.current = currentVersion
      setDocument(
        data.brief?.document ?? newBriefDocument(data.organizationDisciplines, templates),
      )
      setRespondent(data.brief?.respondent_participant_id ?? '')
      setLoadedVersion(currentVersion)
    }
  }, [currentVersion, dirty, data.brief, data.organizationDisciplines, templates])
  React.useEffect(() => {
    if (!dirty && !areaDraftDirty && !referenceDirty) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, areaDraftDirty, referenceDirty])
  const mutation = useMutation({
    mutationFn: async ({
      rpc,
      args,
    }: {
      rpc: string
      args: Record<string, unknown>
    }) => {
      const result = await supabase.rpc(rpc, args)
      if (result.error) throw result.error
      return result.data
    },
    onSuccess: async () => {
      invalidateRequirementsLists(qc, workspaceId, projectId)
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['brief-item-agreements'] }),
        qc.invalidateQueries({ queryKey: ['brief-readiness'] }),
        qc.invalidateQueries({ queryKey: ['brief-feedback'] }),
        qc.invalidateQueries({ queryKey: ['brief-reconciliation'] }),
        qc.invalidateQueries({ queryKey: ['project-areas'] }),
        qc.invalidateQueries({ queryKey: ['area-requirements'] }),
        qc.invalidateQueries({ queryKey: ['requirement-areas'] }),
        qc.invalidateQueries({ queryKey: ['project-setup'] }),
        qc.invalidateQueries({
          predicate: (q) =>
            q.queryKey[0] === 'project' &&
            q.queryKey[1] === projectId &&
            q.queryKey[2] === 'capabilities',
        }),
        qc.invalidateQueries({ queryKey: ['project-brief'] }),
        qc.invalidateQueries({ queryKey: ['studio-overview'] }),
        qc.invalidateQueries({ queryKey: ['overview-project'] }),
        qc.invalidateQueries({ queryKey: ['overview-hub'] }),
      ])
    },
    onError: (err) => setError(humanizeError(err)),
  })
  const blocker = useBlocker(
    dirty || areaDraftDirty || referenceDirty || saving,
  )
  useNavigationConfirm(blocker, areaDraftDirty ? 'Your unsaved brief, space or reference changes will be lost.' : 'Your unsaved brief changes will be lost.')
  const busy = mutation.isPending || uploading
  const history = data.revisions.find((r) => r.id === historyId)
  const shownDocument = history?.document ?? document
  const files = history?.attachments ?? data.files
  const canEditDocument =
    !history && (data.canEdit || (!data.brief && data.canManage))
  const editable = canEditDocument && !busy
  const stale = dirty && loadedVersion !== currentVersion
  const currentRevision = data.revisions.find(
    (r) => r.id === data.brief?.current_revision_id,
  )
  const shownRevision = history ?? currentRevision
  const handoffState = useBriefRequirementChanges(
    projectId,
    currentRevision?.id ?? '',
    tab === 'agreement' &&
      !history &&
      data.brief?.status === 'agreed' &&
      data.canManage,
  )
  const packageRevision =
    history ??
    (['awaiting_agreement', 'agreed'].includes(data.brief?.status ?? '')
      ? currentRevision
      : undefined)
  const direction = useBriefDirection(
    projectId,
    tab === 'agreement' && !packageRevision,
  )
  const reviewAreas = useProjectAreas(
    projectId,
    tab === 'agreement' && !packageRevision,
  )
  const reviewDocument =
    packageRevision?.document ??
    withCurrentAreaLabels(document, reviewAreas.data?.areas ?? [])
  const reviewFiles = packageRevision?.attachments ?? data.files
  const reviewReferences = packageRevision
    ? (packageRevision.document.referenceSelection ?? [])
    : (direction.data ?? [])
  const proposalAccess = useBriefProposalAccess(
    projectId,
    tab === 'agreement' && !history && data.brief?.status === 'agreed',
  )
  const readinessContext = useBriefReadiness(
    projectId,
    respondent,
    currentVersion,
    tab === 'agreement' &&
      !history &&
      (!data.brief ||
        data.brief.status === 'draft' ||
        data.brief.status === 'submitted'),
  )
  const readiness = briefReadiness({
    data,
    document,
    respondent,
    metadata: readinessContext.data,
    metadataError: readinessContext.isError,
    checking: readinessContext.isFetching,
    previewLoading: direction.isFetching,
    previewError: direction.isError,
    dirty,
    stale,
    areaDirty: areaDraftDirty,
    uploading,
    loadedVersion,
  })
  React.useEffect(() => {
    const target = readinessFocus?.target
    if (!target || target.kind === 'item') return
    const id =
      target.kind === 'field'
        ? `brief-${target.id}`
        : target.kind === 'reference'
          ? `brief-reference-${target.field}-${target.id}`
          : target.kind === 'approver'
            ? 'brief-approver'
            : target.kind === 'requirements'
              ? 'brief-add-item'
              : null
    if (!id) return
    const frame = window.requestAnimationFrame(() => {
      const el = window.document.getElementById(id)
      if (el) {
        const focusable = (el as HTMLInputElement).disabled
          ? el.parentElement
          : el
        focusable?.focus()
        el.scrollIntoView({ block: 'center', behavior: 'smooth' })
      }
    })
    return () => window.cancelAnimationFrame(frame)
  }, [readinessFocus, tab])

  const mutateDocument = (fn: (doc: BriefDocument) => BriefDocument) => {
    editGeneration.current++
    setSaveFailed(false)
    setDocument(fn)
    setDirty(true)
    setError(null)
  }
  const changeField = (id: string, patch: Partial<BriefField>) =>
    mutateDocument((d) => ({
      ...d,
      fields: d.fields.map((f) => (f.id === id ? { ...f, ...patch } : f)),
    }))
  const changeItem = (id: string, patch: Partial<BriefItem>) =>
    mutateDocument((d) => ({
      ...d,
      items: d.items.map((i) => (i.id === id ? { ...i, ...patch } : i)),
    }))
  const run = async (rpc: string, args: Record<string, unknown>) => {
    setError(null)
    try {
      const result = await mutation.mutateAsync({ rpc, args })
      return { ok: true, result }
    } catch {
      return { ok: false, result: null }
    }
  }
  const save = async () => {
    if (saveInFlight.current || !canEditDocument) return false
    if (stale) {
      setSaveFailed(true)
      setError('Load the latest brief before saving your changes.')
      return false
    }
    const generation = editGeneration.current,
      snapshot = latest.current
    saveInFlight.current = true
    setSaving(true)
    setSaveFailed(false)
    setError(null)
    try {
      await qc.cancelQueries({ queryKey: ['project-brief'] })
      const result = await supabase.rpc('save_project_brief_with_approvers', {
        p_project_id: projectId,
        p_document: snapshot.document,
        p_expected_version: versionRef.current,
        p_approver_ids:
          snapshot.document.approverIds ??
          (snapshot.respondent ? [snapshot.respondent] : []),
      })
      if (result.error) throw result.error
      versionRef.current = Number(result.data)
      setLoadedVersion(Number(result.data))
      await qc.invalidateQueries({ queryKey: ['project-brief'] })
      if (editGeneration.current === generation) setDirty(false)
      void qc.invalidateQueries({ queryKey: ['brief-readiness'] })
      void qc.invalidateQueries({ queryKey: ['overview-project'] })
      return true
    } catch (err) {
      setSaveFailed(true)
      setError(humanizeError(err))
      if ((err as { code?: string }).code === 'PT409')
        void qc.invalidateQueries({ queryKey: ['project-brief'] })
      return false
    } finally {
      saveInFlight.current = false
      setSaving(false)
    }
  }
  const saveRef = React.useRef(save)
  saveRef.current = save
  React.useEffect(() => {
    if (!dirty || !canEditDocument || saveFailed || saving || busy || stale)
      return
    const timer = window.setTimeout(() => void saveRef.current(), 1000)
    return () => window.clearTimeout(timer)
  }, [
    document,
    respondent,
    dirty,
    canEditDocument,
    saveFailed,
    saving,
    busy,
    stale,
  ])
  const saveOnBlur = () => {
    if (dirty && !saving && !saveFailed && !busy) void saveRef.current()
  }
  const transition = async (action: string) => {
    if (saving || dirty || referenceDirty) return
    if (
      action === 'submit' &&
      (readinessContext.data?.canSubmit === false ||
        !readiness.teamReady ||
        areaDraftDirty ||
        uploading ||
        stale)
    )
      return
    if (
      action === 'request_agreement' &&
      (direction.isFetching ||
        direction.isError ||
        direction.isPending ||
        !readiness.clientReady ||
        !readinessContext.data?.canRequest ||
        areaDraftDirty ||
        uploading ||
        stale)
    )
      return
    const result = await run('transition_project_brief', {
      p_project_id: projectId,
      p_expected_version: loadedVersion,
      p_action: action,
    })
    if (result.ok) {
      setHistoryId('')
      setConfirmedRevision('')
      toast.success('Brief stage updated')
    }
  }
  const respond = async (decision: 'agreed' | 'changes_requested') => {
    if (
      decision === 'agreed' &&
      (!confirmed || dirty || stale || areaDraftDirty)
    )
      return
    const result = await run('respond_project_brief', {
      p_project_id: projectId,
      p_revision_id: decision === 'agreed' ? confirmedRevision : confirmationId,
      p_decision: decision,
      p_comment: decisionComment,
    })
    if (result.ok) {
      setDecisionComment('')
      setConfirmedRevision('')
      toast.success(
        decision === 'agreed'
          ? 'Brief agreement recorded'
          : 'Changes requested',
      )
    }
  }
  const returnToCurrent = () => {
    setHistoryId('')
    setConfirmedRevision('')
    if (params.has('revision')) {
      const next = new URLSearchParams(params)
      next.delete('revision')
      setParams(next, { replace: true, preventScrollReset: true })
    }
  }
  const copyAgreementLink = async () => {
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}${briefUrl(projectId)}?step=agreement`,
      )
      toast.success('Agreement link copied')
    } catch {
      toast.error('Could not copy the link')
    }
  }
  const statusAction = async (
    action: Exclude<AgreementAction, 'proposal' | null>,
  ) => {
    if (action === 'current') {
      returnToCurrent()
      return
    }
    if (action === 'copy') {
      void copyAgreementLink()
      return
    }
    if (action === 'feedback') {
      window.document.getElementById('brief-change-feedback')?.focus()
      window.document
        .getElementById('brief-change-feedback')
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      return
    }
    if (action === 'view_agreed' && currentRevision) {
      setHistoryId(currentRevision.id)
      setConfirmedRevision('')
      return
    }
    if (action === 'review_revision') {
      if (!currentRevision || !data.canRespond) return
      if (
        dirty &&
        !(await confirmAction({ title: 'Discard changes?', description: `Your edits will be lost and revision ${currentRevision.number} will open.`, confirmLabel: "Discard changes", tone: 'danger' }))
      )
        return
      setDocument(currentRevision.document)
      setRespondent(currentRevision.respondent_participant_id)
      setLoadedVersion(currentVersion)
      setDirty(false)
      setConfirmedRevision('')
    }
    if (action === 'review' || action === 'review_revision') {
      changeTab('agreement')
      window.requestAnimationFrame(() => {
        const el = window.document.getElementById('brief-review-package')
        el?.focus()
        el?.scrollIntoView({ block: 'start', behavior: 'smooth' })
      })
      return
    }
    changeTab('brief')
  }
  const readinessAction = async (target: ReadinessTarget) => {
    if (target.kind === 'save') {
      void save()
      return
    }
    if (target.kind === 'retryReferences') {
      void direction.refetch()
      return
    }
    if (target.kind === 'retry') {
      void readinessContext.refetch()
      return
    }
    if (target.kind === 'reload') {
      if (
        dirty &&
        !(await confirmAction({ title: 'Discard changes?', description: "Your edits will be lost and the latest saved brief will open.", confirmLabel: "Discard changes", tone: 'danger' }))
      )
        return
      setDirty(false)
      void queryClientRefresh()
      return
    }
    if (target.kind === 'field') {
      if (!document.fields.some((f) => f.id === target.id) && canEditDocument) {
        const core = CORE_FIELDS.find((f) => f.id === target.id)
        if (core) {
          if (document.fields.length >= 60) {
            setError('Remove an unused question before adding another.')
            return
          }
          mutateDocument((d) => ({ ...d, fields: [...d.fields, { ...core }] }))
        }
      }
      changeTab('brief')
    } else if (target.kind === 'item' || target.kind === 'requirements')
      changeTab('requirements')
    else if (target.kind === 'reference') changeTab('references')
    else if (target.kind === 'approver') changeTab('agreement')
    setReadinessFocus((prev) => ({ target, nonce: (prev?.nonce ?? 0) + 1 }))
  }
  const queryClientRefresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['project-brief'] }),
      readinessContext.refetch(),
    ])
  }
  const upload = async (file: File) => {
    if (file.size > 10 * 1024 * 1024) {
      setError('Choose a reference file of 10 MB or less.')
      return
    }
    setUploading(true)
    setError(null)
    const path = `${projectId}/${crypto.randomUUID()}`
    try {
      const result = await supabase.storage
        .from('brief-references')
        .upload(path, file, {
          contentType: file.type || 'application/octet-stream',
          upsert: false,
        })
      if (result.error) throw result.error
      const registered = await run('register_project_brief_file', {
        p_project_id: projectId,
        p_expected_version: loadedVersion,
        p_path: path,
        p_name: file.name,
      })
      if (!registered.ok)
        await supabase.storage.from('brief-references').remove([path])
    } catch (err) {
      setError(humanizeError(err))
    } finally {
      setUploading(false)
    }
  }
  const threads = clarificationThreads(data.notes),
    openThreads = threads.filter((t) => !t.resolution)
  const postNote = async (body: string) => {
    const r = await run('add_project_brief_note', {
      p_project_id: projectId,
      p_body: body,
    })
    return r.ok
  }
  const assign = (ids: string[]) => {
    const selected = [...ids].sort()
    editGeneration.current++
    setRespondent(selected[0] ?? '')
    setDocument((d) => ({ ...d, approverIds: selected }))
    setDirty(true)
    setSaveFailed(false)
  }
  const questionCount = (id: string) =>
    threads
      .filter((t) => t.questionId === id)
      .reduce((n, t) => n + 1 + t.replies.length + (t.resolution ? 1 : 0), 0)
  const moveQuestion = (id: string, targetId: string) =>
    mutateDocument((d) => {
      const fields = [...d.fields],
        from = fields.findIndex((f) => f.id === id),
        to = fields.findIndex((f) => f.id === targetId)
      if (
        from < 0 ||
        to < 0 ||
        sectionForQuestion(id, fields[from].section) !== sectionForQuestion(targetId, fields[to].section)
      )
        return d
      const [field] = fields.splice(from, 1)
      fields.splice(to, 0, field)
      return { ...d, fields }
    })
  const addQuestion = (section: string) => {
    const id = section + '-' + crypto.randomUUID()
    mutateDocument((d) => ({
      ...d,
      fields: [
        ...d.fields,
        { id, label: 'Additional question', help: '', answer: '' },
      ],
    }))
  }
  const commitments = shownDocument.items.filter((i) =>
    ['mandatory', 'preference'].includes(i.kind),
  )
  const openItems = shownDocument.items.filter(
    (i) => i.kind === 'question' && !i.resolution?.trim(),
  )
  const checklist = [
    {
      id: 'goals',
      label: 'Goals and deliverables',
      done: ['objective', 'deliverables'].every((id) =>
        shownDocument.fields.find((f) => f.id === id)?.answer.trim(),
      ),
    },
    {
      id: 'scope',
      label: 'Scope defined',
      done: Boolean(
        shownDocument.fields.find((f) => f.id === 'scope')?.answer.trim(),
      ),
      optional: true,
    },
    {
      id: 'decision-makers',
      label: 'Client approvers chosen',
      done: packageRevision
        ? Boolean(packageRevision.respondent_participant_id)
        : readinessContext.data?.approver?.available === true &&
          readinessContext.data?.allApproversReady === true &&
          !readinessContext.data?.approver?.pending &&
          (!data.canManage || !readinessContext.data?.approver?.isRequester),
    },
    {
      id: 'open-questions',
      label: 'No open questions',
      done: !openThreads.length && !openItems.length,
    },
    {
      id: 'requirements',
      label: 'Requirements have clear checks',
      done: activeChecksReady,
    },
    ...(data.canManage
      ? [
          {
            id: 'agreement',
            label: 'Lead reviewed',
            done:
              data.brief?.status === 'awaiting_agreement' ||
              data.brief?.status === 'agreed' ||
              readinessContext.data?.leadReviewed === true,
            review: true,
          },
        ]
      : []),
  ]
  const readyChecks = checklist.filter((c) => !c.optional)
  const done = checklist.filter((c) => c.done).length
  const sendReady =
    readiness.clientReady &&
    readyChecks.every((c) => c.done) &&
    !dirty &&
    !saving &&
    !busy &&
    !referenceDirty
  const statusText = history
    ? `Revision ${history.number}`
    : data.brief?.status === 'awaiting_agreement'
      ? 'Waiting on ' +
        (currentRevision?.approvals
          ?.filter((a) => !a.decision)
          .map((a) => a.name)
          .join(', ') ||
          data.approvers.find((a) => a.id === respondent)?.name ||
          'client approvers')
      : data.brief?.status === 'agreed'
        ? 'Agreed'
        : data.brief?.status === 'submitted'
          ? 'Team review'
          : 'Draft'
  const outline = [
    ...questionSections.slice(0, 2),
    { id: 'requirements', label: 'Requirements', ids: [] },
    ...questionSections
      .slice(2)
      .filter(
        (s) =>
          !['design-details', 'other-details'].includes(s.id) ||
          shownDocument.fields.some((field) => sectionForQuestion(field.id, field.section) === s.id),
      ),
    { id: 'spaces', label: 'Spaces', ids: [] },
    { id: 'references', label: 'References', ids: [] },
    { id: 'open-questions', label: 'Open questions', ids: [] },
  ]
  return (
    <div className="lign-warm brief-page">
      <nav aria-label="Brief sections" className="brief-outline">
        {outline.map((s) => {
          const progress = questionProgress(shownDocument.fields, s.id),
            count =
              s.id === 'decision-makers'
                ? { answered: respondent ? 1 : 0, total: 1 }
                : progress
          return (
            <a
              key={s.id}
              href={'#' + s.id}
              aria-current={activeSection === s.id ? 'location' : undefined}
              onClick={(e) => {
                e.preventDefault()
                goSection(s.id)
              }}
            >
              <span>{s.label}</span>
              <span>
                {s.id === 'open-questions'
                  ? openThreads.length + openItems.length
                  : count.total
                    ? `${count.answered}/${count.total}`
                    : '—'}
              </span>
            </a>
          )
        })}
      </nav>
      <main className="brief-middle">
        <div className="brief-toolbar">
          <div className="brief-actions">
            <Badge className="brief-status-pill">{statusText}</Badge>
            {!history && (
              <span
                role="status"
                aria-live="polite"
                className="brief-save-state"
              >
                {saving || (dirty && !saveFailed) ? (
                  'Saving…'
                ) : saveFailed ? (
                  <button className="brief-link" onClick={() => void save()}>
                    Couldn't save. Retry
                  </button>
                ) : (
                  <>
                    <Check size={14} /> Saved
                  </>
                )}
              </span>
            )}
          </div>
          {canEditDocument && (
            <div className="brief-actions">
              <button className="brief-link" aria-expanded={scopesOpen} aria-controls={scopesId}
                onClick={() => setScopesOpen((open) => !open)}>
                Add design scopes
              </button>
              <button className="brief-link" onClick={() => setCustomising((v) => !v)}>
                {customising ? 'Done' : 'Customise questions'}
              </button>
            </div>
          )}
        </div>
        {studioMember && canEditDocument && data.brief?.status === 'draft' && <BriefEnquiryContext projectId={projectId} />}
        {customising && (
          <div className="brief-customise-banner">
            <strong>Editing questions for this project</strong>
            <button
              className="brief-link"
              onClick={() => setCustomising(false)}
            >
              Done
            </button>
            <p>
              Goals and deliverables stay required. Your starting brief may require other answers.
            </p>
          </div>
        )}
        {canEditDocument && (
          <fieldset className="brief-design-scopes" id={scopesId} hidden={!scopesOpen} disabled={!editable}>
            <legend>Design scopes</legend>
            <p>Select the scopes that apply. Removing a scope keeps its questions and answers.</p>
            <div className="brief-template-options">
              {[...BRIEF_TEMPLATES, ...customDisciplines.map((discipline) => ({ ...discipline, fields: [] }))].map((base) => {
                const fields = templates?.[base.id]?.map((field) => ({ ...field, answer: '' })) ?? base.fields
                const template = { ...base, fields }
                const selected = shownDocument.disciplines.includes(template.id)
                const missingQuestions = template.fields.some(
                  (question) => !shownDocument.fields.some((field) => field.id === question.id),
                )
                const descriptionId = `${scopesId}-${template.id}`
                return (
                  <div key={template.id}>
                    <label>
                      <input
                        type="checkbox"
                        aria-label={template.label}
                        aria-describedby={descriptionId}
                        checked={selected}
                        disabled={!selected && shownDocument.disciplines.length >= 6}
                        onChange={(event) => mutateDocument((document) => setBriefTemplate(document, template, event.target.checked))}
                      />
                      <span>
                        <strong>{template.label}</strong>
                        <small id={descriptionId}>{template.description}</small>
                      </span>
                    </label>
                    {selected && missingQuestions && editable && (
                      <button type="button" className="brief-link"
                        onClick={() => mutateDocument((document) => setBriefTemplate(document, template, true))}>
                        Add missing {template.label.toLowerCase()} questions
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          </fieldset>
        )}
        {error && (
          <p role="alert" className="brief-error">
            {error}
          </p>
        )}
        {stale && (
          <p role="alert" className="brief-error">
            A newer brief was saved. Your edits are preserved.{' '}
            <button
              className="brief-link"
              onClick={async () => {
                if (
                  (await confirmAction({ title: 'Discard changes?', description: "Your edits will be lost and the latest brief will open.", confirmLabel: "Discard changes", tone: 'danger' }))
                ) {
                  setDirty(false)
                  setSaveFailed(false)
                  void queryClientRefresh()
                }
              }}
            >
              Reload latest brief
            </button>
          </p>
        )}
        {data.revisions.length > 0 && (
          <label className="brief-history-label">
            View revision
            <select
              id="brief-history"
              value={historyId}
              disabled={
                dirty || saving || busy || areaDraftDirty || referenceDirty
              }
              onChange={(e) => {
                setHistoryId(e.target.value)
                setConfirmedRevision('')
              }}
            >
              <option value="">Current brief</option>
              {data.revisions.map((r) => (
                <option key={r.id} value={r.id}>
                  Revision {r.number} ·{' '}
                  {r.decision?.decision === 'agreed'
                    ? 'Agreed'
                    : r.decision?.decision === 'changes_requested'
                      ? 'Changes requested'
                      : r.id === data.brief?.current_revision_id &&
                          data.brief.status === 'awaiting_agreement'
                        ? 'Awaiting agreement'
                        : 'Previous request'}
                </option>
              ))}
            </select>
          </label>
        )}
        {outline
          .filter(
            (s) => !['spaces', 'references', 'open-questions'].includes(s.id),
          )
          .map((s) => (
            <section
              id={'brief-section-' + s.id}
              data-brief-section
              key={s.id}
              aria-labelledby={'brief-heading-' + s.id}
              className="brief-section"
            >
              <div className="brief-card-heading">
                <h2 id={'brief-heading-' + s.id}>{s.label}</h2>
                {['scope', 'budget-timing', 'design-details', 'other-details'].includes(s.id) && (
                  <span className="brief-muted">Optional</span>
                )}
              </div>
              {s.id === 'decision-makers' && (
                <div className="brief-approver-field">
                  <fieldset
                    id="brief-approver"
                    disabled={!editable || !data.canManage}
                  >
                    <legend>Who agrees the brief?</legend>
                    <p className="brief-muted">
                      Every selected person must agree.
                    </p>
                    {[
                      ...data.approvers,
                      ...(
                        shownDocument.approverIds ??
                        (respondent ? [respondent] : [])
                      )
                        .filter(
                          (id) => !data.approvers.some((a) => a.id === id),
                        )
                        .map((id) => ({
                          id,
                          name:
                            (packageRevision?.approvals?.find(
                              (a) => a.participantId === id,
                            )?.name ?? 'Previously selected approver') +
                            ' (unavailable)',
                          pending: false,
                        })),
                    ].map((a) => (
                      <label key={a.id} className="brief-approver-choice">
                        <input
                          type="checkbox"
                          checked={(
                            shownDocument.approverIds ??
                            (history?.respondent_participant_id
                              ? [history.respondent_participant_id]
                              : respondent
                                ? [respondent]
                                : [])
                          ).includes(a.id)}
                          onChange={(e) =>
                            assign(
                              e.target.checked
                                ? [
                                    ...(document.approverIds ??
                                      (respondent ? [respondent] : [])),
                                    a.id,
                                  ]
                                : (
                                    document.approverIds ??
                                    (respondent ? [respondent] : [])
                                  ).filter((id) => id !== a.id),
                            )
                          }
                        />
                        {a.name}
                        {a.pending ? ' (invitation pending)' : ''}
                      </label>
                    ))}
                    {!data.approvers.length && (
                      <p className="brief-muted">
                        Invite a client approver to this project.
                      </p>
                    )}
                  </fieldset>
                  {(packageRevision ?? currentRevision)?.approvals && (
                    <div className="brief-approval-progress">
                      <p className="font-medium">
                        {
                          (packageRevision ??
                            currentRevision)!.approvals!.filter(
                            (a) => a.decision === 'agreed',
                          ).length
                        }{' '}
                        of{' '}
                        {
                          (packageRevision ?? currentRevision)!.approvals!
                            .length
                        }{' '}
                        agreed
                      </p>
                      {(packageRevision ?? currentRevision)!.approvals!.map(
                        (a) => (
                          <p key={a.participantId}>
                            {a.name} ·{' '}
                            {a.decision === 'agreed'
                              ? 'Agreed'
                              : a.decision === 'changes_requested'
                                ? 'Changes requested'
                                : 'Waiting'}
                            {a.at
                              ? ' · ' + new Date(a.at).toLocaleDateString()
                              : ''}
                            {a.note && (
                              <span className="block brief-muted">
                                {a.note}
                              </span>
                            )}
                          </p>
                        ),
                      )}
                    </div>
                  )}
                  {canEditDocument && projectContext.canInvite && (
                    <button
                      className="brief-link"
                      onClick={projectContext.openInvite}
                    >
                      Invite someone
                    </button>
                  )}
                </div>
              )}
              {s.id === 'requirements' ? (
                <div className="brief-requirements">
                  <p className="brief-muted">
                    One requirement, preference or assumption per item, with a
                    clear check.
                  </p>
                  <BriefRequirementList
                    document={shownDocument}
                    data={data}
                    projectId={projectId}
                    canEdit={canEditDocument}
                    busy={busy}
                    change={changeItem}
                    save={saveOnBlur}
                    hasAreas={Boolean(reviewAreas.data?.areas.length)}
                    remove={(id) => {
                      if (
                        shownDocument.items.some((i) =>
                          i.dependencyIds?.includes(id),
                        )
                      ) {
                        toast.error(
                          'Remove dependencies before removing this item.',
                        )
                        return
                      }
                      mutateDocument((d) => ({
                        ...d,
                        items: d.items.filter((i) => i.id !== id),
                      }))
                    }}
                  />
                  {editable && (
                    <BriefRequirementExamples
                      disciplines={shownDocument.disciplines}
                      disabled={shownDocument.items.length >= 100}
                      add={(title, acceptance) => {
                        const item = { ...newBriefItem(), title, acceptance }
                        mutateDocument((document) => document.items.length >= 100
                          ? document
                          : { ...document, items: [...document.items, item] })
                      }}
                    />
                  )}
                  {editable && (
                    <button
                      id="brief-add-item"
                      className="brief-secondary"
                      disabled={shownDocument.items.length >= 100}
                      onClick={() => {
                        const item = {
                          ...newBriefItem(),
                          title: 'New requirement',
                        }
                        mutateDocument((d) => ({
                          ...d,
                          items: [...d.items, item],
                        }))
                      }}
                    >
                      Add requirement
                    </button>
                  )}
                </div>
              ) : (
                shownDocument.fields
                  .filter((f) => sectionForQuestion(f.id, f.section) === s.id)
                  .map((field) => (
                    <BriefQuestion
                      key={field.id}
                      field={field.id === 'budget' && !history && projectContext.project.regional_defaults?.currency
                        ? { ...field, help: `Budget currency: ${projectContext.project.regional_defaults.currency}. Include what the budget covers and anything still to agree.` }
                        : field}
                      editable={editable}
                      customising={customising}
                      count={questionCount(field.id)}
                      change={(patch) => changeField(field.id, patch)}
                      remove={() =>
                        mutateDocument((d) => ({
                          ...d,
                          fields: d.fields.filter((f) => f.id !== field.id),
                        }))
                      }
                      move={(delta) => {
                        const local = shownDocument.fields.filter(
                            (f) => sectionForQuestion(f.id, f.section) === s.id,
                          ),
                          target =
                            local[
                              local.findIndex((f) => f.id === field.id) + delta
                            ]
                        if (target) moveQuestion(field.id, target.id)
                      }}
                      drop={(id) => moveQuestion(id, field.id)}
                      ask={() => setAskId(field.id)}
                      save={saveOnBlur}
                    />
                  ))
              )}
              {customising && s.id !== 'requirements' && (
                <button
                  className="brief-link"
                  disabled={shownDocument.fields.length >= 60}
                  onClick={() => addQuestion(s.id)}
                >
                  + Add question
                </button>
              )}
            </section>
          ))}
        <section
          id="brief-section-spaces"
          data-brief-section
          className="brief-section"
        >
          <div className="brief-card-heading">
            <h2>Spaces</h2>
            <span className="brief-muted">Optional</span>
          </div>
          <div className="brief-space-summary">
            {(packageRevision
              ? Array.from(
                  new Map(
                    packageRevision.document.items
                      .flatMap((i) => i.areaSnapshot ?? [])
                      .map((a) => [a.id, { id: a.id, path: a.path }]),
                  ).values(),
                )
              : (reviewAreas.data?.areas.filter((a) => !a.archived) ?? [])
            ).map((a) => (
              <Link
                key={a.id}
                className="brief-link"
                to={requirementsUrl(projectId) + '?space=' + a.id}
              >
                {a.path}
              </Link>
            ))}
            <Link className="brief-secondary" to={requirementsUrl(projectId)}>
              Manage spaces and requirements
            </Link>
          </div>
        </section>
        <section
          id="brief-section-references"
          data-brief-section
          className="brief-section"
        >
          <div className="brief-card-heading">
            <h2>References</h2>
            <span className="brief-muted">Optional</span>
          </div>
          {referencesOpen || history || packageRevision ? (
            <React.Suspense fallback={<p>Loading references…</p>}>
              <BriefInlineReferences
                projectId={projectId}
                workspaceId={workspaceId}
                snapshot={packageRevision?.document.referenceSelection}
                onDirtyChange={setReferenceDirty}
              />
            </React.Suspense>
          ) : (
            <div className="brief-dashed">
              <p>Collect references: images, links or Library collections</p>
              <button
                className="brief-secondary"
                onClick={() => setReferencesOpen(true)}
              >
                Add references
              </button>
            </div>
          )}
          <details className="brief-reference-files">
            <summary>
              Links and supporting files (
              {shownDocument.references.length + files.length})
            </summary>
            {shownDocument.references.map((ref) => (
              <div className="brief-link-fields" key={ref.id}>
                {editable ? (
                  <>
                    <label>
                      Reference label
                      <input
                        id={'brief-reference-label-' + ref.id}
                        value={ref.label}
                        maxLength={200}
                        onChange={(e) =>
                          mutateDocument((d) => ({
                            ...d,
                            references: d.references.map((r) =>
                              r.id === ref.id
                                ? { ...r, label: e.target.value }
                                : r,
                            ),
                          }))
                        }
                      />
                    </label>
                    <label>
                      Reference URL
                      <input
                        id={'brief-reference-url-' + ref.id}
                        type="url"
                        value={ref.url}
                        onChange={(e) =>
                          mutateDocument((d) => ({
                            ...d,
                            references: d.references.map((r) =>
                              r.id === ref.id
                                ? { ...r, url: e.target.value }
                                : r,
                            ),
                          }))
                        }
                      />
                    </label>
                    <button
                      className="brief-link"
                      onClick={() =>
                        mutateDocument((d) => ({
                          ...d,
                          references: d.references.filter(
                            (r) => r.id !== ref.id,
                          ),
                        }))
                      }
                    >
                      Remove link
                    </button>
                  </>
                ) : (
                  <a
                    className="brief-link"
                    href={ref.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {ref.label}
                  </a>
                )}
              </div>
            ))}
            {editable && (
              <button
                className="brief-link"
                onClick={() =>
                  mutateDocument((d) => ({
                    ...d,
                    references: [
                      ...d.references,
                      { id: crypto.randomUUID(), label: '', url: '' },
                    ],
                  }))
                }
              >
                Add a reference link
              </button>
            )}
            {files.map((f) => (
              <div className="brief-file" key={f.id}>
                <ReferenceDownload file={f} />
                {editable && (
                  <button
                    className="brief-link"
                    disabled={dirty || saving}
                    onClick={() =>
                      void run('remove_project_brief_file', {
                        p_project_id: projectId,
                        p_expected_version: loadedVersion,
                        p_file_id: f.id,
                      })
                    }
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
            {editable && (
              <label>
                Upload supporting file
                <input
                  type="file"
                  disabled={dirty || saving || !data.brief}
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.docx,.xlsx"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (file) void upload(file)
                  }}
                />
              </label>
            )}
          </details>
        </section>
        <section
          id="brief-section-open-questions"
          data-brief-section
          className="brief-section"
        >
          <h2>Open questions</h2>
          <BriefOpenQuestions
            data={data}
            document={shownDocument}
            post={postNote}
            busy={busy}
          />
          {shownDocument.items
            .filter((i) => i.kind === 'question')
            .map((item) => (
              <div className="brief-thread" key={item.id}>
                <h3>{item.title}</h3>
                <p>{item.detail}</p>
                <TextField
                  id={'item-resolution-' + item.id}
                  label="Answer / resolution"
                  value={item.resolution}
                  disabled={!editable}
                  onChange={(resolution) => changeItem(item.id, { resolution })}
                />
              </div>
            ))}
        </section>
        <section
          id="brief-section-agreement"
          data-brief-section
          className="brief-section brief-review-section"
        >
          <details
            open={
              reviewOpen ||
              Boolean(
                history || data.canRespond || data.brief?.status === 'agreed',
              )
            }
          >
            <summary>
              <ChevronDown size={16} />{' '}
              {data.canRespond
                ? 'Review and respond'
                : history
                  ? 'Saved agreement revision'
                  : 'Review package and history'}
            </summary>
            <div className="brief-review-content">
              {!history && (
                <BriefAgreementStatus
                  data={data}
                  canPrepareProposal={
                    proposalAccess.data === true && !proposalAccess.isError
                  }
                  checkingProposal={proposalAccess.isLoading}
                  proposalError={proposalAccess.isError}
                  retryProposal={() => void proposalAccess.refetch()}
                  workspaceId={workspaceId}
                  projectId={projectId}
                  busy={busy}
                  dirty={dirty}
                  areaDirty={areaDraftDirty}
                  onAction={statusAction}
                />
              )}
              {!history &&
                data.brief?.status === 'agreed' &&
                handoffState.data &&
                (!handoffState.data.prepared ||
                  handoffState.data.pending > 0) && (
                  <aside
                    role="status"
                    className="rounded-lg border border-[var(--attention-line)] bg-[var(--attention-fill)] p-4 text-sm"
                  >
                    <strong>
                      {handoffState.data.prepared
                        ? 'Agreed · requirement updates pending.'
                        : 'Agreed · requirement handoff needs review.'}
                    </strong>{' '}
                    {handoffState.data.prepared
                      ? 'Complete the requirement handoff before starting another brief revision.'
                      : 'Prepare and review the requirement handoff. The agreed brief remains fixed.'}{' '}
                    <button
                      className="auth-link"
                      onClick={() =>
                        window.document
                          .getElementById('brief-reconciliation')
                          ?.scrollIntoView({
                            block: 'start',
                            behavior: 'smooth',
                          })
                      }
                    >
                      Review requirement changes
                    </button>
                  </aside>
                )}
              <BriefReviewPackage
                areas={reviewAreas.data?.areas ?? []}
                areaError={reviewAreas.isError}
                retryAreas={() => void reviewAreas.refetch()}
                document={reviewDocument}
                files={reviewFiles}
                references={reviewReferences}
                referenceLoading={!packageRevision && direction.isLoading}
                referenceError={!packageRevision && direction.isError}
                onRetry={() => void direction.refetch()}
                revision={packageRevision}
                data={data}
                metadata={readinessContext.data}
                canEdit={canEditDocument && !packageRevision && !busy}
                dirty={dirty}
                onEdit={readinessAction}
                download={(file) => <ReferenceDownload file={file} />}
              />
              <BriefRevisionComparison
                key={packageRevision?.id ?? 'working'}
                revisions={data.revisions}
                revision={packageRevision}
                owners={data.owners}
                current={{
                  document: reviewDocument,
                  files: reviewFiles,
                  references: reviewReferences,
                }}
                loading={!packageRevision && direction.isFetching}
                error={!packageRevision && direction.isError}
                onRetry={() => void direction.refetch()}
                dirty={dirty}
              />
              {!history && currentRevision && (
                <BriefItemAgreements
                  projectId={projectId}
                  revisionId={currentRevision.id}
                  version={loadedVersion}
                  savedReady={!dirty && !stale && !areaDraftDirty && !busy}
                  onChanged={() => setConfirmedRevision('')}
                />
              )}
              {!history && (
                <BriefFeedbackTracker
                  projectId={projectId}
                  data={data}
                  savedReady={!dirty && !stale && !areaDraftDirty && !busy}
                  briefVersion={loadedVersion}
                  canEdit={canEditDocument && !packageRevision && !busy}
                  onEdit={readinessAction}
                  onView={(id) => {
                    if (dirty || areaDraftDirty) return
                    setHistoryId(id)
                    setConfirmedRevision('')
                  }}
                />
              )}
              <section
                id="brief-review-decision"
                aria-label="Brief review decision"
                className={panel}
              >
                <h2 className="font-semibold">Review and agreement</h2>
                {!history && data.canRespond && (
                  <div className="space-y-3 rounded-lg border border-[var(--color-border)] p-4">
                    <h3 className="font-medium">
                      Your agreement on revision {currentRevision?.number}
                    </h3>
                    <p className={help}>
                      Review the complete saved package above before recording
                      your decision. Your agreement applies only to this
                      revision.
                    </p>
                    <TextField
                      id="brief-decision-comment"
                      label="Agreement note or changes requested"
                      value={decisionComment}
                      onChange={setDecisionComment}
                      disabled={busy}
                    />
                    <label className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={confirmed}
                        disabled={busy}
                        onChange={(e) =>
                          setConfirmedRevision(
                            e.target.checked ? confirmationId : '',
                          )
                        }
                      />
                      I agree to this brief revision, including its
                      requirements, preferences, assumptions and references.
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        disabled={
                          !confirmed || busy || dirty || stale || areaDraftDirty
                        }
                        onClick={() => void respond('agreed')}
                      >
                        Agree all
                      </Button>
                      {commitments.length > 1 && (
                        <Button
                          variant="secondary"
                          disabled={busy || dirty || saving}
                          onClick={() => {
                            const section = window.document.querySelector(
                              '[aria-label="Item agreements"]',
                            )
                            const first = section?.querySelector('details')
                            if (first) first.open = true
                            section?.scrollIntoView({
                              block: 'start',
                              behavior: 'smooth',
                            })
                          }}
                        >
                          Agree part
                        </Button>
                      )}
                      <Button
                        variant="secondary"
                        disabled={!decisionComment.trim() || busy}
                        onClick={() => void respond('changes_requested')}
                      >
                        Request changes
                      </Button>
                    </div>
                  </div>
                )}
                {shownRevision && (
                  <div className="space-y-2 text-sm">
                    <p>
                      Revision {shownRevision.number} · reviewed by project
                      leadership {relative(shownRevision.created_at)}
                    </p>
                    {shownRevision.decision ? (
                      <>
                        <p>
                          <strong>
                            {shownRevision.decision.decision === 'agreed'
                              ? 'Agreed'
                              : 'Changes requested'}
                          </strong>{' '}
                          by {shownRevision.decision.actorName} ·{' '}
                          {relative(shownRevision.decision.created_at)}
                        </p>
                        {shownRevision.decision.comment && (
                          <p className="whitespace-pre-wrap">
                            {shownRevision.decision.comment}
                          </p>
                        )}
                      </>
                    ) : (
                      <p className={help}>
                        {shownRevision.id === data.brief?.current_revision_id &&
                        data.brief.status === 'awaiting_agreement'
                          ? 'Waiting for the remaining selected approvers.'
                          : 'This request is no longer current.'}
                      </p>
                    )}
                  </div>
                )}
              </section>
              {!history &&
                data.brief?.status === 'agreed' &&
                shownRevision?.decision?.decision === 'agreed' &&
                data.canManage && (
                  <BriefReconciliation
                    owners={data.owners}
                    projectId={projectId}
                    workspaceId={workspaceId}
                    revision={shownRevision}
                  />
                )}
            </div>
          </details>
        </section>
      </main>
      <aside className="brief-ready" aria-label="Ready to send">
        <h2>Ready to send?</h2>
        <p className="brief-muted">
          {done} of {checklist.length} done
        </p>
        <div
          className="brief-progress"
          role="progressbar"
          aria-label="Brief readiness"
          aria-valuenow={done}
          aria-valuemin={0}
          aria-valuemax={checklist.length}
        >
          <span style={{ width: (100 * done) / checklist.length + '%' }} />
        </div>
        <ul id="brief-readiness-checklist">
          {checklist.map((c) => (
            <li key={c.id}>
              <button
                aria-pressed={'review' in c ? c.done : undefined}
                onClick={() => {
                  if (c.id === 'requirements') {
                    navigate(requirementsUrl(projectId))
                    return
                  }
                  if ('review' in c && data.canManage && !dirty && !saving) {
                    void run('review_project_brief', {
                      p_project_id: projectId,
                      p_expected_version: currentVersion,
                    }).then((r) => {
                      if (r.ok) {
                        setReviewOpen(true)
                        void readinessContext.refetch()
                      }
                    })
                  }
                  goSection(c.id)
                }}
              >
                {c.done ? (
                  <Check className="brief-success" size={17} />
                ) : (
                  <Circle size={17} />
                )}
                <span>
                  {c.label}
                  {c.optional && <small>Recommended</small>}
                  {'review' in c && !c.done && (
                    <small>Review the saved package</small>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {!history &&
          (!data.brief ||
            ['draft', 'submitted'].includes(data.brief.status)) && (
            <>
              <button
                className="brief-primary"
                disabled={!data.canManage || !sendReady}
                aria-describedby="brief-readiness-checklist"
                onClick={() => setSendOpen(true)}
              >
                Send for agreement
              </button>
              {data.canEdit &&
                !data.canManage &&
                data.brief?.status === 'draft' && (
                  <button
                    className="brief-secondary"
                    disabled={
                      busy ||
                      saving ||
                      !readiness.teamReady ||
                      readinessContext.data?.canSubmit === false
                    }
                    onClick={() => void transition('submit')}
                  >
                    Submit for team review
                  </button>
                )}
              {readiness.blocking
                .filter(
                  (c) =>
                    ![
                      'objective',
                      'deliverables',
                      'questions',
                      'approver',
                      'saved',
                    ].includes(c.id),
                )
                .map((c) => (
                  <p key={c.id} className="brief-check-hint">
                    {c.title}
                    {c.actions?.[0] && (
                      <button
                        className="brief-link"
                        onClick={() => readinessAction(c.actions![0].target)}
                      >
                        {c.actions[0].label}
                      </button>
                    )}
                  </p>
                ))}
            </>
          )}
        {!history && data.brief?.status === 'awaiting_agreement' && (
          <div className="brief-request-status">
            <strong>{statusText}</strong>
            {data.canManage && (
              <div className="brief-actions">
                <button
                  className="brief-link"
                  onClick={() => void copyAgreementLink()}
                >
                  Remind · copy link
                </button>
                <button
                  className="brief-link"
                  disabled={busy || saving}
                  onClick={() => void transition('return_to_draft')}
                >
                  Withdraw
                </button>
              </div>
            )}
            {data.canRespond && (
              <button
                className="brief-primary"
                onClick={() => goSection('agreement')}
              >
                Review and respond
              </button>
            )}
          </div>
        )}
        {!history && data.canManage && data.brief?.status === 'submitted' && (
          <button
            className="brief-link"
            disabled={busy || saving}
            onClick={() => void transition('return_to_draft')}
          >
            Return to draft
          </button>
        )}
        {!history && data.canManage && data.brief?.status === 'agreed' && (
          <button
            className="brief-secondary"
            disabled={
              busy ||
              saving ||
              handoffState.isFetching ||
              handoffState.isError ||
              (handoffState.data?.pending ?? 0) > 0
            }
            onClick={() => void transition('revise')}
          >
            Start a new revision
          </button>
        )}
        <p className="brief-ready-footnote">
          Spaces and references are optional. The approver can agree the whole
          brief or ask for changes.
        </p>
      </aside>
      <BriefAskDialog
        key={askId ?? 'closed'}
        questionId={askId}
        close={() => setAskId(null)}
        document={shownDocument}
        data={data}
        post={postNote}
        busy={busy}
      />
      <Dialog open={sendOpen} onOpenChange={setSendOpen}>
        <DialogContent size="md" className="lign-warm brief-dialog">
          <DialogHeader>
            <DialogTitle>Send for agreement</DialogTitle>
            <DialogDescription>
              Review this saved brief, then request agreement from{' '}
              {data.approvers
                .filter((a) => (document.approverIds ?? [respondent]).includes(a.id))
                .map((a) => a.name)
                .join(', ') || 'the selected approvers'}
              . Every selected person must agree to this saved revision.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <label htmlFor="brief-send-message">Optional message</label>
            <textarea
              id="brief-send-message"
              maxLength={2500}
              value={sendMessage}
              onChange={(e) => setSendMessage(e.target.value)}
            />
            <p className="brief-muted">
              Your message is added to the project’s brief notes.
            </p>
          </DialogBody>
          <DialogFooter>
            <button
              data-modal-cancel
              className="brief-secondary"
              onClick={() => setSendOpen(false)}
            >
              Cancel
            </button>
            <button
              data-modal-primary
              className="brief-primary"
              disabled={!sendReady || busy}
              onClick={async () => {
                if (
                  sendMessage.trim() &&
                  !(await postNote(
                    encodeBriefNote({
                      text: sendMessage.trim(),
                      message: true,
                    }),
                  ))
                )
                  return
                await transition('request_agreement')
                setSendMessage('')
                setSendOpen(false)
              }}
            >
              Send for agreement
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
