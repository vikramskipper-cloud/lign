import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Download } from 'lucide-react'
import { useSession } from '@/auth/SessionProvider'
import { useVersionFiles, type VersionFileRow } from '@/features/files/queries'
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

const surface = 'rounded-xl border border-[#e7e1d7] bg-white'
const muted = 'text-sm text-[#5e5950]'
const link = 'auth-link inline-flex min-h-10 items-center text-sm'
const revisionPill = 'rounded-md bg-[#f3efe8] px-2 py-1 font-mono text-xs'
const primary = 'bg-[#c2410c] text-white hover:bg-[#9a3412]'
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
      <div className="lign-warm mx-auto max-w-[1120px] p-5 md:p-7">
        <section className={surface + ' space-y-2 p-5'}>
          <h2 className="text-lg font-semibold">Shared drawings</h2>
          <p className={muted}>View the exact revisions shared with you.</p>
          {caps['approval.view'] && (
            <Link to={base + '/approvals'} className={link}>
              View approvals
            </Link>
          )}
        </section>
      </div>
    )

  const { drawings, drafts, issued } = delivery.data
  const ready = drawings.filter(isReady)
  const waiting = drawings.filter((drawing) => !drawing.ready)

  return (
    <div className="lign-warm mx-auto max-w-[1120px] space-y-6 p-5 md:p-7">
      <section className={surface} aria-labelledby="delivery-ready-title">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#efeae2] p-5">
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
          <ul className="divide-y divide-[#efeae2]">
            {ready.map((drawing) => (
              <li
                key={drawing.versionId}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-[#e8f1ea] text-[#2f6b43]">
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
          <details className="border-t border-[#efeae2] px-5">
            <summary className="min-h-10 cursor-pointer py-3 text-sm font-medium">
              Drawings with steps remaining ({waiting.length})
            </summary>
            <ul className="divide-y divide-[#efeae2] pb-2">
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
      <PackageList title="Issued packages" packages={issued} base={base} />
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
}: {
  title: string
  packages: DeliveryPackage[]
  base: string
}) {
  return (
    <section className={surface} aria-label={title}>
      <div className="flex items-center justify-between gap-3 border-b border-[#efeae2] px-5 py-3">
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
        <ul className="divide-y divide-[#efeae2]">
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
                <Link className={link} to={base + '/release/' + item.id}>
                  {item.status === 'draft' ? 'Open draft' : 'Open package'}
                </Link>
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
                <DownloadFile key={file.id} file={file} />
              ))}
            </ul>
          )}
        </DialogBody>
        <DialogCloseFooter />
      </DialogContent>
    </Dialog>
  )
}

function DownloadFile({ file }: { file: VersionFileRow }) {
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const filename =
    file.display_name ||
    file.file.storage_ref.split('/').at(-1) ||
    'Drawing file'

  async function download() {
    setError(false)
    setBusy(true)
    try {
      const { data, error } = await supabase.storage
        .from('lign-files')
        .createSignedUrl(file.file.storage_ref, 60, { download: filename })
      if (error || !data?.signedUrl)
        throw error ?? new Error('Download link unavailable')
      const anchor = document.createElement('a')
      anchor.href = data.signedUrl
      anchor.download = filename
      anchor.click()
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="modal-row flex flex-wrap items-center justify-between gap-x-3 text-sm">
      <span className="min-w-0 break-words">{filename}</span>
      <Button
        variant="secondary"
        size="lg"
        disabled={busy}
        onClick={() => void download()}
        aria-label={'Download ' + filename}
      >
        {busy ? 'Preparing…' : 'Download'}
      </Button>
      {error && (
        <p className="basis-full text-[#b4410f]" role="alert">
          Could not download this file. Try again.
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
            Select the exact revisions to include. The package opens as a draft for
            you to review and publish.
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
                    className="accent-[#c2410c]"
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
              <p role="alert" className="text-sm text-[#b4410f]">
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
              <p role="alert" className="text-sm text-[#b4410f]">
                Select up to 100 revisions per package.
              </p>
            )}
            {create.isError && (
              <p className="text-sm text-[#b4410f]" role="alert">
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
