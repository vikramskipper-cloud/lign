import { useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogBody,
  DialogHeader,
  DialogFooter,
  DialogClose,
} from '@/ui/dialog'
import type { BriefDocument } from './model'
import type { ProjectBriefData } from './queries'
import {
  clarificationThreads,
  encodeBriefNote,
  decodeBriefNote,
} from './briefPageModel'
import { relative } from '@/lib/formatDate'
export function BriefAskDialog({
  questionId,
  close,
  document,
  data,
  post,
  busy,
}: {
  questionId: string | null
  close: () => void
  document: BriefDocument
  data: ProjectBriefData
  post: (body: string) => Promise<boolean>
  busy: boolean
}) {
  const [text, setText] = useState('')
  const field = document.fields.find((f) => f.id === questionId),
    threads = clarificationThreads(data.notes).filter(
      (n) => n.questionId === questionId,
    )
  return (
    <Dialog
      open={questionId !== null}
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent size="md" className="lign-warm brief-dialog">
        <DialogHeader>
          <DialogTitle>{field?.label ?? 'Ask about the brief'}</DialogTitle>
          <DialogDescription>
            Clarify this question with the project team.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="brief-thread-history">
            {threads.map((n) => (
              <div key={n.id}>
                <p className="brief-muted">
                  {n.authorName} · {relative(n.created_at)} ·{' '}
                  {n.resolution ? 'Resolved' : 'Open'}
                </p>
                <p>{n.text}</p>
                {n.replies.map((r) => (
                  <p key={r.id}>
                    {r.authorName}: {r.text}
                  </p>
                ))}
                {n.resolution && <p>Resolution: {n.resolution.text}</p>}
              </div>
            ))}
          </div>
          {data.canComment ? (
            <>
              <label htmlFor="brief-ask-note">Your question</label>
              <textarea
                id="brief-ask-note"
                disabled={busy}
                value={text}
                maxLength={2500}
                onChange={(e) => setText(e.target.value)}
              />
            </>
          ) : (
            <p className="brief-muted">You can read the clarification history.</p>
          )}
        </DialogBody>
        <DialogFooter>
          <DialogClose type="button" data-modal-cancel>
            {data.canComment ? 'Cancel' : 'Close'}
          </DialogClose>
          {data.canComment && (
            <button
              data-modal-primary
              className="brief-primary"
              disabled={!text.trim() || busy}
              onClick={async () => {
                if (
                  await post(
                    encodeBriefNote({
                      questionId: questionId ?? undefined,
                      text: text.trim(),
                    }),
                  )
                ) {
                  setText('')
                  close()
                }
              }}
            >
              Post question
            </button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
export function BriefOpenQuestions({
  data,
  document,
  post,
  busy,
}: {
  data: ProjectBriefData
  document: BriefDocument
  post: (body: string) => Promise<boolean>
  busy: boolean
}) {
  const threads = clarificationThreads(data.notes),
    [reply, setReply] = useState<Record<string, string>>({})
  const groups = Array.from(new Set(threads.map((t) => t.questionId ?? '')))
  return (
    <div className="brief-threads">
      {data.notes
        .map(decodeBriefNote)
        .filter((n) => n.message)
        .map((n) => (
          <div className="brief-thread" key={n.id}>
            <span className="brief-muted">
              Agreement message · {n.authorName} · {relative(n.created_at)}
            </span>
            <p>{n.text}</p>
          </div>
        ))}
      {!threads.length && (
        <p className="brief-muted">
          No open questions. Use Ask beside a question to start a conversation.
        </p>
      )}
      {groups.map((group) => (
        <div key={group}>
          <h3>
            {document.fields.find((f) => f.id === group)?.label ??
              (group ? 'Previous question' : 'General discussion')}
          </h3>
          {threads
            .filter((t) => (t.questionId ?? '') === group)
            .map((t) => (
              <article key={t.id} className="brief-thread">
                <div className="brief-card-heading">
                  <span className="brief-muted">
                    {t.authorName} · {relative(t.created_at)}
                  </span>
                  <span
                    className={t.resolution ? 'brief-success' : 'brief-link'}
                  >
                    {t.resolution ? 'Resolved' : 'Open'}
                  </span>
                </div>
                <p>{t.text}</p>
                {t.replies.map((r) => (
                  <div className="brief-reply" key={r.id}>
                    <span className="brief-muted">
                      {r.authorName} · {relative(r.created_at)}
                    </span>
                    <p>{r.text}</p>
                  </div>
                ))}
                {t.resolution ? (
                  <div className="brief-reply">
                    <span className="brief-success">
                      Resolved by {t.resolution.authorName}
                    </span>
                    <p>{t.resolution.text}</p>
                  </div>
                ) : (
                  data.canComment && (
                    <div className="brief-resolution">
                      <label htmlFor={'thread-' + t.id}>
                        Reply or resolution
                      </label>
                      <textarea
                        id={'thread-' + t.id}
                        disabled={busy}
                        value={reply[t.id] ?? ''}
                        maxLength={2500}
                        onChange={(e) =>
                          setReply((v) => ({ ...v, [t.id]: e.target.value }))
                        }
                      />
                      <div className="brief-actions">
                        <button
                          className="brief-secondary"
                          disabled={busy || !reply[t.id]?.trim()}
                          onClick={async () => {
                            if (
                              await post(
                                encodeBriefNote({
                                  parentId: t.id,
                                  text: reply[t.id].trim(),
                                }),
                              )
                            )
                              setReply((v) =>
                                v[t.id] === reply[t.id]
                                  ? { ...v, [t.id]: '' }
                                  : v,
                              )
                          }}
                        >
                          Reply
                        </button>
                        <button
                          className="brief-link"
                          disabled={busy || !reply[t.id]?.trim()}
                          onClick={async () => {
                            if (
                              await post(
                                encodeBriefNote({
                                  resolves: t.id,
                                  text: reply[t.id].trim(),
                                }),
                              )
                            )
                              setReply((v) =>
                                v[t.id] === reply[t.id]
                                  ? { ...v, [t.id]: '' }
                                  : v,
                              )
                          }}
                        >
                          Resolve
                        </button>
                      </div>
                    </div>
                  )
                )}
              </article>
            ))}
        </div>
      ))}
    </div>
  )
}
