import { useState } from 'react'
import { toast } from 'sonner'
import { Link, useNavigate } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Download } from 'lucide-react'
import { useSession } from '@/auth/SessionProvider'
import { useVersionFiles } from '@/features/files/queries'
import { useProjectPage } from '@/features/projects/projectPageContext'
import { humanizeError } from '@/features/shared/errors'
import { invalidateReleasesLists } from '@/features/shared/invalidate'
import { supabase } from '@/lib/supabase'
import { packageLabel } from './packageLabels'
import { Button } from '@/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  DialogTrigger,
  DialogBody,
  DialogHeader,
  DialogCloseFooter,
  useCopyLinkDialog,
} from '@/ui/dialog'

interface Revision {
  assetId: string
  name: string
  versionId: string
  sequence: number
}

interface Drawing {
  assetId: string
  name: string
  versionId: string | null
  sequence: number | null
  ready: boolean
  approvalId: string | null
  blockers: string[]
}

interface DeliveryPackage {
  id: string
  name: string
  code: string | null
  type: string | null
  status: 'draft' | 'released' | 'superseded'
  issuedAt: string | null
  publisher: string | null
  drawings: Revision[]
}

interface Delivery {
  drawings: Drawing[]
  drafts: DeliveryPackage[]
  issued: DeliveryPackage[]
}

const blockers: Record<string, string> = {
  no_revision: 'Upload the first drawing revision.',
  revision_unpublished: 'Publish the latest revision after internal review.',
  outdated_delivery_revision: 'Publish the latest drawing revision.',
  no_approved_request: 'Get client sign-off on this revision.',
  critical_requirements_unsatisfied: 'Resolve unmet critical requirements.',
  critical_requirements_unassessed: 'Check outstanding critical requirements.',
}

const surface = 'rounded-xl border border-[var(--line)] bg-white'
const muted = 'text-sm text-[var(--muted)]'
const link = 'auth-link inline-flex min-h-10 items-center text-sm'
const revisionPill = 'rounded-md bg-[var(--paper-2)] px-2 py-1 font-mono text-xs'
const primary = 'bg-deep text-white hover:bg-deep-hover'
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

function drawingPath(base: string, assetId: string, versionId: string) {
  return base + '/asset/' + assetId + '/v/' + versionId
}

function isReady(drawing: Drawing): drawing is Drawing & Revision {
  return (
    drawing.ready && drawing.versionId !== null && drawing.sequence !== null
  )
}

export function Component() {
  const { project, caps } = useProjectPage()
  const { user } = useSession()
  const base = `/workspace/${project.workspace_id}/project/${project.id}`
  const delivery = useQuery({
    queryKey: ['project-delivery', project.id, user?.id],
    enabled: Boolean(user && caps['release.view']),
    refetchInterval: 15_000,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .rpc('get_project_delivery', { p_project_id: project.id })
        .abortSignal(signal)
      if (error) throw error
      return data as Delivery | null
    },
  })

  if (!caps['release.view'])
    return <p className="p-6">Delivery access is required.</p>
  if (delivery.isPending)
    return (
      <p className="p-6" role="status">
        Loading delivery…
      </p>
    )
  if (delivery.isError)
    return (
      <p className="p-6" role="alert">
        Could not load delivery.{' '}
        <button className={link} onClick={() => void delivery.refetch()}>
          Retry
        </button>
      </p>
    )
  if (!delivery.data)
    return (
      <SharedDelivery
        projectId={project.id}
        base={base}
        canViewApprovals={Boolean(caps['approval.view'])}
      />
    )

  const { drawings, drafts, issued } = delivery.data
  const ready = drawings.filter(isReady)
  const waiting = drawings.filter((drawing) => !drawing.ready)

  return (
    <div className="lign-warm mx-auto max-w-[1120px] space-y-6 p-5 md:p-7">
      <section className={surface} aria-labelledby="delivery-ready-title">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--paper-2)] p-5">
          <div>
            <h2 id="delivery-ready-title" className="text-xl font-semibold">
              Ready to issue
            </h2>
            <p className={'mt-1 ' + muted}>
              Approved revisions eligible for final delivery.
            </p>
          </div>
          {caps['release.create'] &&
            !project.archived_at &&
            project.status !== 'archived' && (
              <CreatePackage
                projectId={project.id}
                workspaceId={project.workspace_id}
                base={base}
                ready={ready}
              />
            )}
        </div>
        {ready.length === 0 ? (
          <p className={'p-5 ' + muted}>No drawings are ready to issue.</p>
        ) : (
          <ul className="divide-y divide-[var(--paper-2)]">
            {ready.map((drawing) => (
              <li
                key={drawing.versionId}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-[var(--success-fill)] text-[var(--success)]">
                    <Check size={18} aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{drawing.name}</span>
                      <span className={revisionPill}>V{drawing.sequence}</span>
                    </div>
                    <p className={muted}>Client approved</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-3">
                  {drawing.approvalId && caps['approval.view'] && (
                    <Link
                      to={base + '/approval/' + drawing.approvalId}
                      className={link}
                    >
                      Approval
                    </Link>
                  )}
                  <DownloadDrawing drawing={drawing} />
                  <Button asChild variant="secondary" size="lg">
                    <Link
                      to={drawingPath(base, drawing.assetId, drawing.versionId)}
                    >
                      Preview
                    </Link>
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {waiting.length > 0 && (
          <details className="border-t border-[var(--paper-2)] px-5">
            <summary className="min-h-10 cursor-pointer py-3 text-sm font-medium">
              Drawings with steps remaining ({waiting.length})
            </summary>
            <ul className="divide-y divide-[var(--paper-2)] pb-2">
              {waiting.map((drawing) => (
                <li
                  key={drawing.assetId}
                  className="flex flex-wrap items-center justify-between gap-x-4 py-3"
                >
                  <div>
                    <p className="text-sm font-medium">
                      {drawing.name}
                      {drawing.sequence !== null && ' · V' + drawing.sequence}
                    </p>
                    <p className={muted}>
                      {drawing.blockers
                        .map(
                          (code) =>
                            blockers[code] ?? 'Check release readiness.',
                        )
                        .join(' ')}
                    </p>
                  </div>
                  <Link
                    className={link}
                    to={
                      drawing.versionId
                        ? drawingPath(base, drawing.assetId, drawing.versionId)
                        : base + '/asset/' + drawing.assetId
                    }
                  >
                    Open design
                  </Link>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>
      <PackageList
        title="Issued packages"
        packages={issued}
        base={base}
        canShare={
          Boolean(caps['project.manage_access']) &&
          !project.archived_at &&
          project.status !== 'archived'
        }
      />
      {drafts.length > 0 && (
        <PackageList
          title="Final package drafts"
          packages={drafts}
          base={base}
        />
      )}
    </div>
  )
}

function PackageList({
  title,
  packages,
  base,
  canShare = false,
}: {
  title: string
  packages: DeliveryPackage[]
  base: string
  canShare?: boolean
}) {
  return (
    <section className={surface} aria-label={title}>
      <div className="flex items-center justify-between gap-3 border-b border-[var(--paper-2)] px-5 py-3">
        <h2 className="text-lg font-semibold">{title}</h2>
        {title === 'Issued packages' && (
          <Link to={base + '/releases'} className={link}>
            Package history
          </Link>
        )}
      </div>
      {packages.length === 0 ? (
        <p className={'p-5 ' + muted}>No packages have been issued yet.</p>
      ) : (
        <ul className="divide-y divide-[var(--paper-2)]">
          {packages.map((item) => (
            <li key={item.id} className="space-y-2 px-5 py-3">
              <div className="flex flex-wrap items-center justify-between gap-x-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-medium">{item.name}</h3>
                    {item.code && (
                      <span className={revisionPill}>{item.code}</span>
                    )}
                  </div>
                  <p className={muted}>
                    {[
                      packageLabel(item.type, item.status),
                      item.issuedAt
                        ? date.format(new Date(item.issuedAt))
                        : null,
                      item.publisher ? 'Issued by ' + item.publisher : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  {canShare &&
                    item.status === 'released' &&
                    item.type === 'final' && <ShareFinalPackage item={item} />}
                  <Link className={link} to={base + '/release/' + item.id}>
                    {item.status === 'draft' ? 'Open draft' : 'Open package'}
                  </Link>
                </div>
              </div>
              <ul
                className="flex flex-wrap gap-x-4"
                aria-label="Included drawings"
              >
                {item.drawings.map((drawing) => (
                  <li key={drawing.versionId}>
                    <Link
                      className={link}
                      to={drawingPath(base, drawing.assetId, drawing.versionId)}
                    >
                      {drawing.name} · V{drawing.sequence}
                    </Link>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

interface SharedFile {
  id: string
  name: string | null
  storageRef: string
  mimeType: string
}

interface SharedPackage {
  id: string
  name: string
  code: string | null
  issuedAt: string
  drawings: {
    versionId: string
    name: string
    sequence: number
    files: SharedFile[]
  }[]
}

export function SharedDelivery({
  projectId,
  base,
  canViewApprovals,
  embedded = false,
}: {
  projectId: string
  base?: string
  canViewApprovals?: boolean
  embedded?: boolean
}) {
  const { user } = useSession()
  const packages = useQuery({
    queryKey: ['shared-final-delivery', projectId, user?.id],
    refetchInterval: 15_000,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .rpc('get_shared_final_delivery', { p_project_id: projectId })
        .abortSignal(signal)
      if (error) throw error
      return data as SharedPackage[]
    },
  })
  return (
    <div
      className={
        embedded ? 'lign-warm' : 'lign-warm mx-auto max-w-[1120px] p-5 md:p-7'
      }
    >
      <section className={surface} aria-label="Shared final drawings">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--paper-2)] px-5 py-3">
          <h2 className="text-lg font-semibold">Shared final drawings</h2>
          {canViewApprovals && base && (
            <Link to={base + '/approvals'} className={link}>
              View approvals
            </Link>
          )}
        </div>
        {packages.isPending ? (
          <p className={'p-5 ' + muted} role="status">
            Loading drawings…
          </p>
        ) : packages.isError ? (
          <p className={'p-5 ' + muted} role="alert">
            Could not load shared drawings.{' '}
            <button className={link} onClick={() => void packages.refetch()}>
              Retry
            </button>
          </p>
        ) : packages.data.length === 0 ? (
          <p className={'p-5 ' + muted}>
            No final packages have been shared with you yet.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--paper-2)]">
            {packages.data.map((item) => (
              <li key={item.id} className="space-y-3 p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-semibold">{item.name}</h3>
                  {item.code && (
                    <span className={revisionPill}>{item.code}</span>
                  )}
                  <span className={muted}>
                    Issued {date.format(new Date(item.issuedAt))}
                  </span>
                </div>
                <ul className="space-y-3">
                  {item.drawings.map((drawing) => (
                    <li key={drawing.versionId} className="space-y-2">
                      <h4 className="text-sm font-medium">
                        {drawing.name} · V{drawing.sequence}
                      </h4>
                      {drawing.files.length ? (
                        <ul className="modal-list">
                          {drawing.files.map((file) => (
                            <DownloadFile key={file.id} {...file} />
                          ))}
                        </ul>
                      ) : (
                        <p className={muted}>No downloadable files.</p>
                      )}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

interface PackageRecipients {
  deliveryPeople?: { id: string; name: string; pending: boolean }[]
  selected: string[]
  people: { id: string; name: string; role: string }[]
}

function ShareFinalPackage({ item }: { item: DeliveryPackage }) {
  const { user } = useSession()
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const [selection, setSelection] = useState<{
    participantIds: string[]
    expectedIds: string[]
  } | null>(null)
  const [email, setEmail] = useState('')
  const [invitationLink, setInvitationLink] = useState<string | null>(null)
  const copyLink = useCopyLinkDialog()
  const key = ['final-delivery-recipients', item.id, user?.id]
  const recipients = useQuery({
    queryKey: key,
    enabled: open,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .rpc('get_final_delivery_recipients', { p_release_id: item.id })
        .abortSignal(signal)
      if (error) throw error
      return data as PackageRecipients
    },
  })
  const save = useMutation({
    mutationFn: async ({
      participantIds,
      expectedIds,
    }: {
      participantIds: string[]
      expectedIds: string[]
    }) => {
      const { error } = await supabase.rpc('set_final_delivery_recipients', {
        p_release_id: item.id,
        p_participant_ids: participantIds,
        p_expected_ids: expectedIds,
      })
      if (error) throw error
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: key })
      setOpen(false)
      setSelection(null)
    },
  })
  const updateGuests = useMutation({
    mutationFn: async (
      action: { email: string } | { stakeholderId: string },
    ) => {
      if ('email' in action) {
        const { data, error } = await supabase.rpc(
          'invite_final_delivery_recipient',
          {
            p_release_id: item.id,
            p_email: action.email,
          },
        )
        if (error) throw error
        return data as { token: string | null; pending: boolean }
      }
      const { error } = await supabase.rpc('revoke_final_delivery_recipient', {
        p_release_id: item.id,
        p_stakeholder_id: action.stakeholderId,
      })
      if (error) throw error
      return null
    },
    onSuccess: (result) => {
      void client.invalidateQueries({ queryKey: key })
      setEmail('')
      setInvitationLink(
        result?.token
          ? `${window.location.origin}/invite/${result.token}`
          : null,
      )
      toast.success(
        result
          ? result.token
            ? 'Invitation queued.'
            : result.pending
              ? 'Package added to the pending invitation.'
              : 'Package shared.'
          : 'Package access removed.',
      )
    },
  })
  const busy = save.isPending || updateGuests.isPending
  const selected = selection?.participantIds ?? recipients.data?.selected ?? []
  const availableIds = new Set(
    recipients.data?.people.map((person) => person.id),
  )
  const hasUnavailableRecipients = selected.some((id) => !availableIds.has(id))

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return
        setOpen(next)
        setSelection(null)
        save.reset()
        updateGuests.reset()
        setEmail('')
        setInvitationLink(null)
      }}
    >
      <DialogTrigger asChild>
        <Button variant="secondary" size="lg">
          Share final drawings
        </Button>
      </DialogTrigger>
      <DialogContent
        className="lign-warm"
        dirty={selection !== null || Boolean(email)}
        dismissDisabled={busy}
      >
        <DialogHeader>
          <DialogTitle>Share final drawings</DialogTitle>
          <DialogDescription>
            {item.name} · Choose who can download these issued files from
            Delivery.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <p className={muted}>
            Recipients get the primary files, specifications, and exports on
            each issued revision.
          </p>
          {recipients.isPending ? (
            <p role="status">Loading recipients…</p>
          ) : recipients.isError ? (
            <p role="alert">{humanizeError(recipients.error)}</p>
          ) : (
            <fieldset className="space-y-1" disabled={busy}>
              <legend className="text-sm font-medium">
                Project participants
              </legend>
              {recipients.data.people.length === 0 && (
                <p className={muted}>No active participants are available.</p>
              )}
              {recipients.data.people.map((person) => (
                <label
                  key={person.id}
                  className="flex min-h-10 items-center gap-3 text-sm"
                >
                  <input
                    type="checkbox"
                    className="size-4 accent-[var(--violet)]"
                    checked={selected.includes(person.id)}
                    onChange={(event) => {
                      const active = selected.filter((id) =>
                        availableIds.has(id),
                      )
                      setSelection({
                        participantIds: event.target.checked
                          ? [...active, person.id]
                          : active.filter((id) => id !== person.id),
                        expectedIds:
                          selection?.expectedIds ?? recipients.data.selected,
                      })
                    }}
                  />
                  <span>
                    {person.name}{' '}
                    <span className="capitalize text-[var(--muted)]">
                      · {person.role}
                    </span>
                  </span>
                </label>
              ))}
              {hasUnavailableRecipients && (
                <p className={muted}>
                  Unavailable recipients will be removed when you save.
                </p>
              )}
            </fieldset>
          )}
          <section
            className="space-y-2 border-t border-[var(--paper-2)] pt-3"
            aria-label="Delivery-only recipients"
          >
            <form
              className="space-y-2"
              onSubmit={(event) => {
                event.preventDefault()
                if (!busy && email.trim())
                  updateGuests.mutate({ email: email.trim() })
              }}
            >
              <label
                htmlFor={`delivery-email-${item.id}`}
                className="block text-sm font-medium"
              >
                Invite a contractor or supplier
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  id={`delivery-email-${item.id}`}
                  type="email"
                  required
                  maxLength={254}
                  placeholder="Email address"
                  className="auth-field flex-1"
                  value={email}
                  disabled={busy}
                  onChange={(event) => setEmail(event.target.value)}
                />
                <Button
                  type="submit"
                  variant="secondary"
                  disabled={busy || !email.trim()}
                >
                  Invite to this package
                </Button>
              </div>
            </form>
            {invitationLink && (
              <Button variant="ghost" onClick={() => copyLink(invitationLink)}>
                Copy invitation link
              </Button>
            )}
            {(recipients.data?.deliveryPeople ?? []).map((person) => (
              <div
                key={person.id}
                className="flex items-center justify-between gap-2 text-sm"
              >
                <span>
                  {person.name}
                  {person.pending && <span className={muted}> · Pending</span>}
                </span>
                <Button
                  variant="ghost"
                  disabled={busy}
                  aria-label={`Remove package access for ${person.name}`}
                  onClick={() =>
                    updateGuests.mutate({ stakeholderId: person.id })
                  }
                >
                  Remove
                </Button>
              </div>
            ))}
            {updateGuests.isError && (
              <p role="alert" className="text-sm text-[var(--violet-text)]">
                {humanizeError(updateGuests.error)}
              </p>
            )}
          </section>
          {save.isError && (
            <p role="alert" className="text-sm text-[var(--violet-text)]">
              {humanizeError(save.error)}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button
            data-modal-cancel
            variant="secondary"
            disabled={busy}
            onClick={() => setOpen(false)}
          >
            Cancel
          </Button>
          <Button
            className={primary}
            disabled={!recipients.isSuccess || recipients.isFetching || busy}
            onClick={() => {
              if (!recipients.data) return
              save.mutate({
                participantIds: selected.filter((id) => availableIds.has(id)),
                expectedIds: selection?.expectedIds ?? recipients.data.selected,
              })
            }}
          >
            {save.isPending ? 'Saving…' : 'Save recipients'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function DownloadDrawing({ drawing }: { drawing: Revision }) {
  const [open, setOpen] = useState(false)
  const files = useVersionFiles(open ? drawing.versionId : undefined)
  const downloadable =
    files.data?.filter((file) => file.file && file.file.status !== 'purged') ??
    []

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="lg">
          <Download aria-hidden="true" /> Download
        </Button>
      </DialogTrigger>
      <DialogContent size="lg" className="lign-warm">
        <DialogHeader>
          <DialogTitle>Download drawing files</DialogTitle>
          <DialogDescription>
            {drawing.name} · V{drawing.sequence}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {files.isPending ? (
            <p role="status">Loading files…</p>
          ) : files.isError ? (
            <p role="alert">
              Could not load files.{' '}
              <button className={link} onClick={() => void files.refetch()}>
                Retry
              </button>
            </p>
          ) : downloadable.length === 0 ? (
            <p className={muted}>No downloadable files on this revision.</p>
          ) : (
            <ul className="modal-list">
              {downloadable.map((file) => (
                <DownloadFile
                  key={file.id}
                  name={file.display_name}
                  storageRef={file.file.storage_ref}
                />
              ))}
            </ul>
          )}
        </DialogBody>
        <DialogCloseFooter />
      </DialogContent>
    </Dialog>
  )
}

const previewableDrawingTypes = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
])

function DownloadFile({
  name,
  storageRef,
  mimeType,
}: {
  name: string | null
  storageRef: string
  mimeType?: string
}) {
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const filename = name || storageRef.split('/').at(-1) || 'Drawing file'
  const canPreview = mimeType && previewableDrawingTypes.has(mimeType)

  async function openFile(preview = false) {
    setError(false)
    setBusy(true)
    const tab = preview ? window.open('', '_blank') : null
    if (tab) tab.opener = null
    try {
      if (preview && !tab) throw new Error('Preview window unavailable')
      const { data, error } = await supabase.storage
        .from('lign-files')
        .createSignedUrl(
          storageRef,
          60,
          preview ? undefined : { download: filename },
        )
      if (error || !data?.signedUrl)
        throw error ?? new Error('Drawing link unavailable')
      if (tab) {
        tab.location.replace(data.signedUrl)
        return
      }

      const anchor = document.createElement('a')
      anchor.href = data.signedUrl
      anchor.download = filename
      anchor.click()
    } catch {
      tab?.close()
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="modal-row flex flex-wrap items-center justify-between gap-x-3 text-sm">
      <span className="min-w-0 break-words">{filename}</span>
      <div className="flex flex-wrap gap-2">
        {canPreview && (
          <Button
            variant="ghost"
            size="lg"
            disabled={busy}
            onClick={() => void openFile(true)}
            aria-label={'Preview ' + filename + ' in a new tab'}
          >
            Preview
          </Button>
        )}
        <Button
          variant="secondary"
          size="lg"
          disabled={busy}
          onClick={() => void openFile()}
          aria-label={'Download ' + filename}
        >
          {busy ? 'Preparing…' : 'Download'}
        </Button>
      </div>
      {error && (
        <p className="basis-full text-[var(--violet-text)]" role="alert">
          Could not open this file. Try again.
        </p>
      )}
    </li>
  )
}

function CreatePackage({
  projectId,
  workspaceId,
  base,
  ready,
}: {
  projectId: string
  workspaceId: string
  base: string
  ready: Revision[]
}) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('Final design package')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const navigate = useNavigate()
  const qc = useQueryClient()
  const selection = ready.filter((drawing) => selected.has(drawing.versionId))
  const missing = selection.length !== selected.size
  const create = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc(
        'create_final_delivery_draft',
        {
          p_project_id: projectId,
          p_name: name.trim(),
          p_version_ids: selection.map((drawing) => drawing.versionId),
        },
      )
      if (error) throw error
      return data as string
    },
    onSuccess: (id) => {
      invalidateReleasesLists(qc, workspaceId, projectId)
      navigate(base + '/release/' + id)
    },
    onError: () =>
      void qc.invalidateQueries({ queryKey: ['project-delivery', projectId] }),
  })

  function changeOpen(value: boolean) {
    if (create.isPending) return
    if (value) {
      setName('Final design package')
      setSelected(
        new Set(ready.slice(0, 100).map((drawing) => drawing.versionId)),
      )
      create.reset()
    }
    setOpen(value)
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button size="lg" className={primary} disabled={ready.length === 0}>
          Prepare final package
        </Button>
      </DialogTrigger>
      <DialogContent size="lg" className="lign-warm">
        <DialogHeader>
          <DialogTitle>Prepare final package</DialogTitle>
          <DialogDescription>
            Select the exact revisions to include. The package opens as a draft
            for you to review and publish.
          </DialogDescription>
        </DialogHeader>
        <form
          className="modal-form"

          onSubmit={(event) => {
            event.preventDefault()
            if (
              name.trim() &&
              selection.length > 0 &&
              selection.length <= 100 &&
              !missing &&
              !create.isPending
            )
              create.mutate()
          }}
        >
          <DialogBody className="space-y-4">
            <label className="block text-sm font-medium">
              Package name
              <input
                className="auth-field mt-1 w-full"
                value={name}
                maxLength={200}
                required
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <fieldset className="modal-list">
              <legend className="px-1 text-sm font-medium">
                Drawing revisions
              </legend>
              {ready.map((drawing) => (
                <label
                  key={drawing.versionId}
                  className="modal-row flex min-h-10 cursor-pointer items-center gap-2 text-sm"
                  data-selected={selected.has(drawing.versionId)}
                >
                  <input
                    type="checkbox"
                    checked={selected.has(drawing.versionId)}
                    className="accent-[var(--violet)]"
                    onChange={(event) => {
                      const checked = event.target.checked
                      setSelected((previous) => {
                        const next = new Set(previous)
                        if (checked) next.add(drawing.versionId)
                        else next.delete(drawing.versionId)
                        return next
                      })
                    }}
                  />
                  {drawing.name}{' '}
                  <span className={revisionPill}>V{drawing.sequence}</span>
                </label>
              ))}
            </fieldset>
            {missing && (
              <p role="alert" className="text-sm text-[var(--violet-text)]">
                A selection changed.{' '}
                <button
                  type="button"
                  className="auth-link underline"
                  onClick={() =>
                    setSelected(
                      new Set(selection.map((drawing) => drawing.versionId)),
                    )
                  }
                >
                  Refresh selection
                </button>
              </p>
            )}
            {selection.length > 100 && (
              <p role="alert" className="text-sm text-[var(--violet-text)]">
                Select up to 100 revisions per package.
              </p>
            )}
            {create.isError && (
              <p className="text-sm text-[var(--violet-text)]" role="alert">
                {humanizeError(create.error)}
              </p>
            )}
          </DialogBody>
          <DialogFooter>
            <Button
              data-modal-cancel
              type="button"
              variant="ghost"
              size="lg"
              disabled={create.isPending}
              onClick={() => changeOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="lg"
              className={primary}
              disabled={
                !name.trim() ||
                selection.length === 0 ||
                selection.length > 100 ||
                missing ||
                create.isPending
              }
            >
              {create.isPending ? 'Creating…' : 'Save package draft'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
