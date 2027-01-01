import {Fragment, useLayoutEffect, useMemo, useRef, useState, type ReactNode} from 'react'
import {Button, IconButton, Spinner, TextInput} from '@primer/react'
import {
  ArrowDownIcon,
  CommentAiIcon,
  CommentIcon,
  CopyIcon,
  FileDiffIcon,
  GearIcon,
  HistoryIcon,
  IssueDraftIcon,
  NoteIcon,
  PlusIcon,
  ProjectIcon,
  SearchIcon,
  TasklistIcon,
  TrashIcon,
} from '@primer/octicons-react'
import {AIComposer} from './AIComposer'
import {AIReviewDialog} from './AIDialog'
import type {ChatSource} from './aiContext'
import {listedModel} from './aiProviders'
import {itemReferences} from './aiReferences'
import {aiSession} from './aiSettings'
import {questionTitle, quoteDraft, useThreads, type ThreadStore} from './aiThreads'
import {message} from './project'
import {Sidebar} from './Sidebar'
import {IssuePeek} from './IssuePeek'
import {useDesk} from './desk'
import type {ChatEntry} from './panels'
import {ghpmCommand, issueDraft} from './ghpm'
import {Markdown} from './Markdown'
import {Busy, Failure, ItemIcon, Menu} from './ui'
import './assistant.css'

type Chat = ReturnType<typeof useThreads>

// Track the first visible Markdown block as well as its pixel offset. It can
// move when a compact window expands and the text wraps onto fewer lines.
function messageBlocks(el: HTMLDivElement) {
  return Array.from(
    el.querySelectorAll<HTMLElement>(':scope > :not(.pp-markdown, .aiViewMarker), :scope > .pp-markdown > *'),
  )
}

function Messages({chat, children}: {chat: Chat; children: ReactNode}) {
  const {view} = useDesk()
  const {viewport, thread, active} = chat
  const {pending, partial, lines, error, activity} = thread
  const log = useRef<HTMLDivElement>(null)
  const anchor = useRef(viewport.reading)
  const [reading, setReading] = useState(!!anchor.current)
  const sending = useRef(!!pending)

  // A resize can clamp scrollTop to the bottom. Only a user scroll should
  // replace the saved paragraph or resume following the stream.
  const restored = useRef({width: 0, height: 0, top: 0})
  function remember(el: HTMLDivElement) {
    const {clientWidth: width, clientHeight: height, scrollTop: top} = el
    const last = restored.current
    if (!active || top === last.top || width !== last.width || height !== last.height) return
    last.top = top
    if (el.scrollHeight - height - top < 32) {
      anchor.current = undefined
    } else {
      const blocks = messageBlocks(el)
      const block = blocks.findIndex((b) => b.offsetTop + b.offsetHeight > top)
      anchor.current = {top, block, inset: top - (blocks[block]?.offsetTop ?? 0)}
    }
    viewport.reading = anchor.current
    setReading(!!anchor.current)
  }

  function restore() {
    const el = log.current
    if (!el) return
    const saved = anchor.current
    const block = saved && saved.top > 0 && messageBlocks(el)[saved.block]
    el.scrollTop = block
      ? block.offsetTop + Math.min(saved.inset, block.offsetHeight - 1)
      : (saved?.top ?? el.scrollHeight)
    restored.current = {width: el.clientWidth, height: el.clientHeight, top: el.scrollTop}
    setReading(!!saved && el.scrollHeight - el.clientHeight - el.scrollTop >= 32)
  }

  function latest() {
    anchor.current = undefined
    if (active) viewport.reading = undefined
    restore()
  }

  useLayoutEffect(() => {
    if (!active || !log.current) return
    viewport.reading = anchor.current
    restore()
    const resize = new ResizeObserver(restore)
    resize.observe(log.current)
    return () => resize.disconnect()
  }, [active, view.id])
  useLayoutEffect(() => {
    if (!anchor.current || (pending && !sending.current)) latest()
    sending.current = !!pending
  }, [pending, partial, lines, error, activity])
  return (
    <div className="aiMessages">
      <div
        className="aiTranscript"
        role="region"
        aria-label="Conversation"
        tabIndex={chat.readOnly ? 0 : undefined}
        data-reading={reading || undefined}
        ref={log}
        onScroll={(e) => remember(e.currentTarget)}
      >
        {children}
      </div>
      {reading && (
        <IconButton
          className="aiLatest"
          aria-label="Jump to latest"
          tooltipDirection="n"
          size="small"
          variant="invisible"
          icon={ArrowDownIcon}
          onClick={() => {
            latest()
            if (chat.readOnly) log.current?.focus({preventScroll: true})
            else focusPrompt()
          }}
        />
      )}
    </div>
  )
}

function AgentActivity({steps, pending}: {steps?: string[]; pending?: boolean}) {
  if (!steps?.length) return null
  return (
    <details className="aiActivity caption" aria-label="Agent activity">
      <summary>
        <SearchIcon size={14} />
        <span className="truncate">
          {pending ? steps.at(-1) : steps.length + (steps.length === 1 ? ' step' : ' steps')}
        </span>
      </summary>
      <ol>
        {steps.map((step, index) => (
          <li key={index}>{step}</li>
        ))}
      </ol>
    </details>
  )
}

function Transcript({chat}: {chat: Chat}) {
  const {p, view, copy, setModal, openItem, add} = useDesk()
  const {thread, context, stale, selectedItem, canComment} = chat
  const {lines: history = [], pending, pendingSource, partial, review, error} = thread
  const last = history.at(-1)
  const retry = last?.role === 'user' && last.text === pending
  const lines = pending
    ? [
        ...(retry ? history.slice(0, -1) : history),
        {role: 'user' as const, text: pending, source: pendingSource},
      ]
    : history
  const spansViews = lines.some((line) => line.source && line.source.viewId !== view.id)
  const reply = last?.role === 'assistant' ? last.text : ''
  const request = history.at(-2)
  const command = request?.role === 'user' ? ghpmCommand(request.text) : undefined
  const issue = command?.id === 'ghpm-issue' ? issueDraft(reply) : undefined
  // Item chats use the same repository lookup as the issue description, independent
  // of the current filter. Focused questions keep their original set of items.
  const linksFor = useMemo(() => {
    const byId = new Map(p.items.map((i) => [i.id, i]))
    const origin = thread.itemId && byId.get(thread.itemId)
    const related =
      origin &&
      !origin.archived &&
      origin.kind !== 'Redacted' &&
      itemReferences(p.items, origin.repo?.nameWithOwner)
    const cache = new Map<ChatSource | undefined, ReturnType<typeof itemReferences>>()
    let projectLinks: ReturnType<typeof itemReferences> | undefined
    return (source?: ChatSource) => {
      if (related) return related
      if (source?.projectWide) return (projectLinks ??= itemReferences(p.items))
      if (!cache.has(source)) {
        const items = source?.itemIds.flatMap((id) => byId.get(id) ?? []) ?? []
        cache.set(source, itemReferences(items))
      }
      return cache.get(source)!
    }
  }, [p.items, thread.itemId])
  const links = linksFor(last?.source)
  const sources = useMemo(() => links.sources(reply), [reply, links])
  const work = command?.id === 'ghpm-work'
  const explicit = work && command.argument.includes('#')
  const targets =
    explicit && !stale
      ? links.mentioned(command.argument).filter((i) => chat.projectWide || context.itemIds.includes(i.id))
      : []
  const comment = explicit
    ? targets.length === 1
      ? targets[0]
      : undefined
    : canComment
      ? selectedItem
      : undefined

  if (!lines.length && !error) return null
  return (
    <Messages chat={chat}>
      {lines.map((line, i) =>
        line.role === 'user' ? (
          <Fragment key={i}>
            {spansViews && line.source && line.source.viewId !== lines[i - 1]?.source?.viewId && (
              <div className="aiViewMarker caption" role="separator" aria-label={line.source.viewName}>
                <span className="truncate">{line.source.viewName}</span>
              </div>
            )}
            <div className="aiQuestion promptCopy">{line.text}</div>
          </Fragment>
        ) : (
          <Fragment key={i}>
            <AgentActivity steps={line.activity} />
            <Markdown references={linksFor(line.source)}>{line.text}</Markdown>
          </Fragment>
        ),
      )}
      {pending && (
        <>
          <AgentActivity steps={thread.activity} pending />
          {partial && <Markdown references={linksFor(pendingSource)}>{partial}</Markdown>}
          {!partial && (
            <span className="caption" role="status">
              Thinking…
            </span>
          )}
        </>
      )}
      {reply && !pending && (
        <>
          {!!sources.length && (
            <details className="aiReferences">
              <summary className="caption">
                {sources.length} referenced {sources.length === 1 ? 'item' : 'items'}
              </summary>
              {sources.map((item) => (
                <button key={item.id} data-peek={item.id} className="choice" onClick={() => openItem(item)}>
                  <ItemIcon item={item} />
                  <span className="truncate">{item.title}</span>
                  <span className="caption truncate">
                    {item.repo?.nameWithOwner}#{item.number}
                  </span>
                </button>
              ))}
            </details>
          )}
          <div className="pp-row aiAnswerActions">
            <IconButton
              aria-label="Copy answer"
              icon={CopyIcon}
              size="small"
              variant="invisible"
              onClick={() => copy(reply)}
            />
            {issue && !stale && p.canUpdate && (
              <IconButton
                aria-label="Review issue"
                icon={IssueDraftIcon}
                variant="invisible"
                size="small"
                onClick={() => add({mode: 'issue', issueDraft: issue})}
              />
            )}
            {!issue && !stale && p.canUpdate && comment && (
              <IconButton
                aria-label={work ? 'Review plan for #' + comment.number : 'Review comment'}
                icon={work ? TasklistIcon : CommentIcon}
                variant="invisible"
                size="small"
                onClick={() => openItem(comment, reply)}
              />
            )}
            {!issue && !stale && p.canUpdate && !p.template && (
              <Menu
                label="More reply actions"
                items={[
                  {
                    label: 'Review status update',
                    icon: <NoteIcon />,
                    run: () => setModal({type: 'update', draft: reply}),
                  },
                ]}
              />
            )}
          </div>
        </>
      )}
      {review && !stale && (
        <>
          <div className="aiChanges">
            {review.summary.slice(0, 3).map(({preview}, i) => (
              <div className="truncate" key={i} title={preview}>
                {preview}
              </div>
            ))}
            {review.summary.length > 3 && <span className="caption">+{review.summary.length - 3} more</span>}
          </div>
          <Button size="small" leadingVisual={FileDiffIcon} onClick={() => setModal({type: 'aiReview'})}>
            Review {review.summary.length} {review.summary.length === 1 ? 'change' : 'changes'}
          </Button>
        </>
      )}
      {error === 'Stopped.' ? (
        <span className="caption" role="status">
          {error}
        </span>
      ) : (
        <Failure text={error || ''} />
      )}
    </Messages>
  )
}

function chatTitle(thread: Chat['thread']) {
  return thread.title || questionTitle(thread.question)
}

function focusPrompt() {
  document
    .querySelector<HTMLTextAreaElement>('.item-shade:not([inert]) textarea[aria-label="Ask AI"]')
    ?.focus()
}

function threadSubject(thread: Chat['thread'], items: Chat['items']) {
  if (!thread.itemId) return 'Project'
  const item = items.find((i) => i.id === thread.itemId)
  return item?.number ? '#' + item.number : 'Item'
}

function ChatStatus({thread}: {thread: Chat['thread']}) {
  if (thread.pending) return <Spinner size="small" aria-label="Working" />
  if (thread.unread) return <span className="aiDot" role="img" aria-label="Unread" />
  return null
}

function History({chat, remove}: {chat: Chat; remove: (thread: Chat['thread']) => void}) {
  const {items, openChat} = useDesk()
  const [query, setQuery] = useState('')
  const search = query.trim().toLowerCase()
  const groups = new Map<string, Chat['threads']>()
  const start = new Date().setHours(0, 0, 0, 0)
  for (const thread of chat.threads) {
    const title = chatTitle(thread)
    if (!title || ![title, threadSubject(thread, items)].join(' ').toLowerCase().includes(search)) continue
    const date = thread.updatedAt ?? 0
    const group = !thread.title
      ? 'Drafts'
      : date >= start
        ? 'Today'
        : date >= start - 6 * 86_400_000
          ? 'Last 7 days'
          : 'Older'
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group)!.push(thread)
  }
  return (
    <div className="aiHistory">
      <TextInput
        autoFocus
        block
        leadingVisual={SearchIcon}
        aria-label="Search chats"
        placeholder="Search chats…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {!groups.size && (
        <div className="hint">{search ? 'No matching chats' : 'No chats in this project yet.'}</div>
      )}
      {Array.from(groups, ([group, entries]) => (
        <section key={group}>
          <h3 className="caption">{group}</h3>
          {entries.map((t) => (
            <div className="pp-row" key={t.id}>
              <button
                className="choice grow"
                aria-current={chat.thread.id === t.id}
                onClick={() => {
                  chat.select(t)
                  openChat(t.itemId)
                }}
              >
                <CommentAiIcon />
                <span className="truncate grow">{chatTitle(t)}</span>
                <span className="caption">{threadSubject(t, items)}</span>
                <ChatStatus thread={t} />
              </button>
              <IconButton
                aria-label="Delete chat"
                size="small"
                icon={TrashIcon}
                variant="invisible"
                onClick={() => remove(t)}
              />
            </div>
          ))}
        </section>
      ))}
    </div>
  )
}

// The same toolbar remains reachable in a floating, expanded or minimized conversation.
export function ChatDock({store, chat, entry}: {store: ThreadStore; chat?: Chat; entry?: ChatEntry}) {
  const {openAI, openChat, closePanel, setModal} = useDesk()
  const configured = !!aiSession()
  const {threads, select, tabs} = store
  const selectedTab = useRef<HTMLButtonElement>(null)
  const activeId = !entry?.history ? chat?.thread.id : undefined
  useLayoutEffect(() => {
    selectedTab.current?.scrollIntoView({block: 'nearest', inline: 'nearest'})
  }, [activeId, tabs.length])
  const working = threads.some((t) => t.pending && !tabs.includes(t))
  const unread = threads.some((t) => t.unread && !tabs.includes(t))
  const newChat = !!chat && configured
  const launchLabel = newChat ? 'New chat' : 'Ask AI'
  function activate(t: Chat['thread']) {
    if (entry && !entry.history && chat?.thread.id === t.id) return closePanel(entry.id)
    select(t)
    if (!entry || entry.history || entry.itemId !== t.itemId) openChat(t.itemId)
  }
  function launch() {
    if (!chat) return openAI()
    if (!configured) return setModal({type: 'aiSettings'})
    chat.start()
    if (entry?.history) openChat(entry.itemId)
    else focusPrompt()
  }
  return (
    <div className="aiDock" role="group" aria-label="AI chats">
      {configured && tabs.length > 0 && (
        <div className="aiTabs" role="group" aria-label="Open chats">
          {tabs.map((t) => (
            <button
              key={t.id}
              className="choice"
              ref={t.id === activeId ? selectedTab : undefined}
              aria-pressed={t.id === activeId}
              title={chatTitle(t)}
              onClick={() => activate(t)}
            >
              <ChatStatus thread={t} />
              <span className="truncate">{chatTitle(t)}</span>
            </button>
          ))}
        </div>
      )}
      <IconButton
        className="aiLauncher"
        aria-label={launchLabel}
        description={
          unread ? launchLabel + ' · Unread replies' : newChat ? 'Start a new chat' : 'Ask AI about this project'
        }
        aria-keyshortcuts={newChat ? undefined : 'Meta+J Control+J'}
        keybindingHint={newChat ? undefined : 'Mod+J'}
        tooltipDirection="n"
        variant="invisible"
        size="small"
        icon={working ? <Spinner size="small" /> : newChat ? PlusIcon : CommentAiIcon}
        notificationIndicator={unread ? 'icon' : undefined}
        onClick={launch}
      />
      {configured && (
        <IconButton
          aria-label="Chat history"
          aria-pressed={!!entry?.history}
          icon={HistoryIcon}
          tooltipDirection="n"
          variant="invisible"
          size="small"
          onClick={() => openChat(entry?.itemId, {history: !entry?.history})}
        />
      )}
    </div>
  )
}

export function ChatPanel({entry, store}: {entry: ChatEntry; store: ThreadStore}) {
  const {panels, closePanel, openChat, modal, setModal, prompt} = useDesk()
  const active = entry === panels.at(-1)
  const minimize = () => closePanel(entry.id)
  const config = aiSession()
  const history = !!(config && entry.history)
  const chat = useThreads(store, entry, active && !history)
  const {thread, update, start, canAsk, loading, stale, readOnly} = chat
  const back = () => openChat(entry.itemId)
  const [quoteError, setQuoteError] = useState('')
  useLayoutEffect(() => setQuoteError(''), [active, thread.id, thread.question])
  useLayoutEffect(() => {
    if (!active || !entry.quote || loading) return
    try {
      if (readOnly || !canAsk) throw Error('Open a writable chat to quote this selection.')
      if (thread.pending) throw Error('Wait for the current reply before adding a selection.')
      update({question: quoteDraft(thread.question ?? '', entry.quote)})
    } catch (error) {
      setQuoteError(message(error))
    }
    focusPrompt()
    openChat(entry.itemId)
  }, [active, entry.quote, loading])
  const hasDraft = !!thread.question?.trim()
  const hasTab = !!config && (!!thread.title || hasDraft)
  useLayoutEffect(() => {
    if (active && !history) store.showTab(thread.id, hasTab)
  }, [thread.id, active, history, hasTab])
  const title = !config ? 'Project skills' : history ? 'Chat history' : thread.title || 'New chat'
  function remove(t: Chat['thread']) {
    prompt({
      title: 'Delete chat?',
      label: 'Delete chat',
      danger: true,
      text:
        '“' +
        chatTitle(t) +
        '” will be deleted from this device. ' +
        (t.pending ? 'This stops the current reply. ' : '') +
        'This can’t be undone.',
      accept: () => chat.remove(t.id),
    })
  }
  return (
    <>
      <Sidebar
        entry={entry}
        label="Ask AI"
        escape={minimize}
        close={() => {
          if (!history) store.showTab(thread.id, false)
          minimize()
        }}
        backToChat={history ? back : undefined}
        header={
          <>
            <strong className="grow panel-title">
              <span className="truncate" title={title}>
                {title}
              </span>
            </strong>
            <Menu
              label="Chat options"
              items={[
                !!thread.itemId && {
                  label: 'Project chat',
                  icon: <ProjectIcon />,
                  run: () => openChat(undefined, {newLayer: true}),
                },
                {label: 'AI settings', icon: <GearIcon />, run: () => setModal({type: 'aiSettings'})},
                !history &&
                  hasTab && {
                    label: 'Delete chat',
                    icon: <TrashIcon />,
                    danger: true,
                    run: () => remove(thread),
                  },
              ]}
            />
          </>
        }
      >
        {history ? (
          <History chat={chat} remove={remove} />
        ) : loading ? (
          <Busy text="Opening chat…" />
        ) : (
          <>
            {config && <Transcript chat={chat} key={thread.id} />}
            <Failure text={quoteError} close={() => setQuoteError('')} />
            {config && readOnly && !thread.pending ? (
              <div className="aiChanged">
                <span className="caption" role="status">
                  {thread.itemId && !chat.subject
                    ? 'This item is no longer available.'
                    : 'This chat uses different AI settings or permissions. Restore them or start a new chat.'}
                </span>
                {hasDraft && (
                  <label className="aiUnsent">
                    <span className="caption">Unsent question</span>
                    <textarea rows={2} value={thread.question} readOnly />
                  </label>
                )}
                {canAsk && (
                  <Button size="small" onClick={hasDraft ? chat.continueDraft : start}>
                    {hasDraft ? 'Use draft in new chat' : 'Start new chat'}
                  </Button>
                )}
              </div>
            ) : (
              <AIComposer
                key={'input-' + thread.id}
                chat={chat}
                model={
                  config && (canAsk || thread.pending)
                    ? (listedModel(config)?.name ?? config.model)
                    : undefined
                }
              />
            )}
          </>
        )}
        {active && <ChatDock store={store} chat={chat} entry={entry} />}
        {active && (
          <IssuePeek
            key={thread.id}
            allowQuote={!history && !loading && !readOnly && !thread.pending && canAsk}
          />
        )}
      </Sidebar>
      {active && modal?.type === 'aiReview' && thread.review && (
        <AIReviewDialog
          close={() => setModal(undefined)}
          stale={!!stale}
          plan={thread.review}
          done={(error) => update({error, review: undefined})}
        />
      )}
    </>
  )
}
