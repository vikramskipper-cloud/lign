import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { Link, useSearchParams } from 'react-router'
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { ArrowDown, AtSign, MessageCircle, Send, X } from 'lucide-react'
import { useSession } from '@/auth/SessionProvider'
import { humanizeError } from '@/features/shared/errors'
import { supabase } from '@/lib/supabase'
import { useNavigationContext } from '@/shell/navigationContext'
import {
  chatArgs,
  chatPath,
  chatsKey,
  useInternalChats,
  type Chat,
  type ChatMessage,
} from './chatQueries'
import './messages.css'

const time = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
  hour12: true,
})

export function Component() {
  const context = useNavigationContext()
  const org = context.organizationId
  const chats = useInternalChats(org, context.isMember)
  const [params] = useSearchParams()
  const workspace = params.get('workspace')
  const project = params.get('project')
  const anchor = Number(params.get('message'))
  const target = Number.isSafeInteger(anchor) && anchor > 0 ? anchor : undefined
  const list = chats.data ?? []
  const active =
    workspace || project
      ? list.find(
          (chat) =>
            chat.workspace_id === workspace && chat.project_id === project,
        )
      : list[0]

  return (
    <div className="messages-page">
      <h1>Messages</h1>
      <div className="messages-layout">
        <nav aria-label="Conversations" className="messages-conversations">
          {[
            [false, 'Team chats'],
            [true, 'Project chats'],
          ].map(([isProject, label]) => {
            const group = list.filter(
              (chat) => Boolean(chat.project_id) === isProject,
            )
            return group.length > 0 ? (
              <section key={String(label)}>
                <h2>{label}</h2>
                {group.map((chat) => (
                  <Link
                    key={chat.project_id ?? chat.workspace_id}
                    to={chatPath(org, chat)}
                    aria-current={
                      (chat.project_id ?? chat.workspace_id) ===
                      (active?.project_id ?? active?.workspace_id)
                        ? 'page'
                        : undefined
                    }
                  >
                    <MessageCircle size={16} aria-hidden="true" />
                    <span>
                      <strong>{chat.title}</strong>
                      {chat.project_id && <small>{chat.workspace_name}</small>}
                    </span>
                    {chat.unread && (
                      <span className="messages-unread">
                        <span className="sr-only">Unread messages</span>
                      </span>
                    )}
                  </Link>
                ))}
              </section>
            ) : null
          })}
        </nav>
        {context.isLoading || (context.isMember && chats.isPending) ? (
          <p role="status" className="messages-empty">
            Loading conversations…
          </p>
        ) : chats.isError ? (
          <div className="messages-empty" role="alert">
            Could not load conversations.{' '}
            <button onClick={() => void chats.refetch()}>Retry</button>
          </div>
        ) : active ? (
          <Conversation
            key={`${active.project_id ?? active.workspace_id}:${target ?? 'latest'}`}
            org={org}
            chat={active}
            anchor={target}
          />
        ) : (
          <p className="messages-empty">
            {workspace || project
              ? 'This conversation is unavailable.'
              : 'Your team and project chats will appear here.'}
          </p>
        )}
      </div>
    </div>
  )
}

function Conversation({
  org,
  chat,
  anchor,
}: {
  org: string | undefined
  chat: Chat
  anchor?: number
}) {
  const { user } = useSession()
  const client = useQueryClient()
  const history = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const previousHeight = useRef<number | null>(null)
  const lastSeen = useRef(0)
  const clientId = useRef<string | null>(null)
  const [body, setBody] = useState('')
  const [mentions, setMentions] = useState<{ id: string; name: string }[]>([])
  const [pickMention, setPickMention] = useState(false)
  const [nearNewest, setNearNewest] = useState(true)
  const [visible, setVisible] = useState(!document.hidden)
  const messageKey = [
    'chat-messages',
    user?.id,
    chat.workspace_id,
    chat.project_id,
    anchor,
  ] as const
  const scopeKey = [
    'chat-messages',
    user?.id,
    chat.workspace_id,
    chat.project_id,
  ] as const
  const listKey = chatsKey(user?.id, org)

  const messages = useInfiniteQuery({
    queryKey: messageKey,
    initialPageParam: anchor ? anchor + 1 : (null as number | null),
    getNextPageParam: (page: ChatMessage[]) =>
      page.length === 50 ? page.at(-1)?.id : undefined,
    refetchInterval: 15_000,
    queryFn: async ({ pageParam, signal }): Promise<ChatMessage[]> => {
      const { data, error } = await supabase
        .rpc('list_internal_chat_messages', {
          ...chatArgs(chat),
          p_before: pageParam,
        })
        .abortSignal(signal)
      if (error) throw error
      return (data ?? []) as ChatMessage[]
    },
  })
  const people = useQuery({
    queryKey: ['chat-people', user?.id, chat.workspace_id, chat.project_id],
    enabled: pickMention,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .rpc('list_internal_chat_people', chatArgs(chat))
        .abortSignal(signal)
      if (error) throw error
      return (data ?? []) as { id: string; name: string }[]
    },
  })
  const send = useMutation({
    mutationFn: async () => {
      clientId.current ??= crypto.randomUUID()
      const { error } = await supabase.rpc('send_internal_chat_message', {
        ...chatArgs(chat),
        p_client_id: clientId.current,
        p_body: body,
        p_mentions: mentions.map((person) => person.id),
      })
      if (error) throw error
    },
    onSuccess: async () => {
      setBody('')
      setMentions([])
      clientId.current = null
      atBottom.current = true
      setNearNewest(true)
      await Promise.all([
        client.invalidateQueries({ queryKey: scopeKey }),
        client.invalidateQueries({ queryKey: listKey }),
      ])
    },
  })

  useEffect(() => {
    const change = () => setVisible(!document.hidden)
    document.addEventListener('visibilitychange', change)
    return () => document.removeEventListener('visibilitychange', change)
  }, [])
  const { workspace_id: workspace, project_id: project } = chat
  const userId = user?.id
  useEffect(() => {
    const channel = supabase
      .channel(`internal-chat:${workspace}:${crypto.randomUUID()}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'chat_messages',
          filter: `workspace_id=eq.${workspace}`,
        },
        (payload) => {
          void client.invalidateQueries({ queryKey: chatsKey(userId, org) })
          if (payload.new.project_id !== project) return
          void client.invalidateQueries({
            queryKey: ['chat-messages', userId, workspace, project],
          })
        },
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          void client.invalidateQueries({
            queryKey: ['chat-messages', userId, workspace, project],
          })
        }
      })
    return () => {
      void supabase.removeChannel(channel)
    }
  }, [workspace, project, userId, org, client])

  const pages = messages.data?.pages
  const latest = pages?.[0]?.[0]?.id
  const rows = [...(pages ?? [])]
    .reverse()
    .flatMap((page) => [...page].reverse())
  useLayoutEffect(() => {
    if (!history.current) return
    const panel = history.current
    if (previousHeight.current !== null) {
      panel.scrollTop += panel.scrollHeight - previousHeight.current
      previousHeight.current = null
    } else if (atBottom.current) panel.scrollTop = panel.scrollHeight
  }, [pages])
  useEffect(() => {
    if (
      anchor ||
      !nearNewest ||
      !visible ||
      !latest ||
      latest <= lastSeen.current
    )
      return
    lastSeen.current = latest
    void supabase
      .rpc('mark_internal_chat_read', {
        p_workspace_id: workspace,
        p_project_id: project,
        p_message_id: latest,
      })
      .then(({ error }) => {
        if (!error)
          void client.invalidateQueries({ queryKey: chatsKey(userId, org) })
        else if (lastSeen.current === latest) lastSeen.current = 0
      })
  }, [
    anchor,
    nearNewest,
    visible,
    latest,
    workspace,
    project,
    userId,
    org,
    client,
  ])

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!body.trim() || send.isPending) return
    send.mutate()
  }

  return (
    <section className="messages-thread" aria-label="Conversation">
      <header>
        <div>
          <h2>{chat.title}</h2>
          <p>
            {chat.project_id
              ? `${chat.workspace_name} · Internal project chat`
              : 'Workspace team chat'}
          </p>
        </div>
        {anchor ? (
          <Link to={chatPath(org, chat)}>
            Latest messages <ArrowDown size={14} />
          </Link>
        ) : null}
      </header>
      <div
        className="messages-history"
        ref={history}
        onScroll={(event) => {
          const pan = event.currentTarget
          atBottom.current =
            pan.scrollHeight - pan.scrollTop - pan.clientHeight < 48
          setNearNewest(atBottom.current)
        }}
      >
        {messages.hasNextPage && (
          <button
            className="messages-secondary"
            disabled={messages.isFetchingNextPage}
            onClick={() => {
              previousHeight.current = history.current?.scrollHeight ?? null
              void messages.fetchNextPage()
            }}
          >
            {messages.isFetchingNextPage ? 'Loading…' : 'Load earlier messages'}
          </button>
        )}
        {messages.isPending ? (
          <p role="status">Loading messages…</p>
        ) : messages.isError ? (
          <p role="alert">
            Could not load messages.{' '}
            <button onClick={() => void messages.refetch()}>Retry</button>
          </p>
        ) : rows.length === 0 ? (
          <p>No messages yet.</p>
        ) : (
          <ol>
            {rows.map((message) => (
              <li
                key={message.id}
                className={
                  message.id === anchor ? 'messages-highlight' : undefined
                }
              >
                <div>
                  <strong>
                    {message.author_id === user?.id
                      ? 'You'
                      : message.author_name}
                  </strong>
                  <time dateTime={message.created_at}>
                    {time.format(new Date(message.created_at))}
                  </time>
                </div>
                {message.mentions.length > 0 && (
                  <span className="messages-mentioned">
                    {message.mentions.map((name) => `@${name}`).join(' · ')}
                  </span>
                )}
                <p>{message.body}</p>
              </li>
            ))}
          </ol>
        )}
      </div>
      {!anchor && !nearNewest && (
        <button
          className="messages-secondary messages-latest"
          onClick={() =>
            history.current?.scrollTo({ top: history.current.scrollHeight })
          }
        >
          Latest messages <ArrowDown size={15} />
        </button>
      )}
      {!anchor && !messages.isError && (
        <form className="messages-composer" onSubmit={submit}>
          {mentions.length > 0 && (
            <div className="messages-mentions">
              {mentions.map((person) => (
                <button
                  key={person.id}
                  type="button"
                  disabled={send.isPending}
                  onClick={() => {
                    clientId.current = null
                    setMentions((old) =>
                      old.filter((item) => item.id !== person.id),
                    )
                  }}
                  aria-label={`Remove mention for ${person.name}`}
                >
                  @{person.name} <X size={13} />
                </button>
              ))}
            </div>
          )}
          <label className="sr-only" htmlFor="chat-message">
            Message
          </label>
          <textarea
            id="chat-message"
            placeholder="Write a message…"
            value={body}
            maxLength={4000}
            rows={2}
            disabled={send.isPending}
            onChange={(event) => {
              clientId.current = null
              setBody(event.target.value)
            }}
          />
          <div className="messages-compose-actions">
            <button
              type="button"
              className="messages-secondary"
              aria-expanded={pickMention}
              onClick={() => setPickMention((open) => !open)}
            >
              <AtSign size={16} /> Mention
            </button>
            <button
              className="messages-send"
              type="submit"
              disabled={!body.trim() || send.isPending}
            >
              <Send size={15} /> {send.isPending ? 'Sending…' : 'Send'}
            </button>
          </div>
          {pickMention && (
            <label className="messages-picker">
              Mention a teammate
              <select
                value=""
                disabled={
                  people.isPending || mentions.length >= 20 || send.isPending
                }
                onChange={(event) => {
                  const person = people.data?.find(
                    (item) => item.id === event.target.value,
                  )
                  if (person) {
                    clientId.current = null
                    setMentions((old) => [...old, person])
                  }
                  setPickMention(false)
                }}
              >
                <option value="">
                  {people.isPending
                    ? 'Loading teammates…'
                    : 'Choose a teammate'}
                </option>
                {(people.data ?? [])
                  .filter(
                    (person) => !mentions.some((item) => item.id === person.id),
                  )
                  .map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.name}
                    </option>
                  ))}
              </select>
              {people.isError && (
                <span role="alert">Could not load teammates.</span>
              )}
            </label>
          )}
          {send.isError && <p role="alert">{humanizeError(send.error)}</p>}
        </form>
      )}
    </section>
  )
}
