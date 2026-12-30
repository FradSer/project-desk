import {useEffect, useMemo, useRef, useState} from 'react'
import {Button, IconButton, Spinner} from '@primer/react'
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  CommentAiIcon,
  CopyIcon,
  GearIcon,
  HistoryIcon,
  PlusIcon,
  ScreenFullIcon,
  ScreenNormalIcon,
  TrashIcon,
} from '@primer/octicons-react'
import {AIComposer} from './AIComposer'
import {AIReviewDialog, AISettingsDialog} from './AIDialog'
import {listedModel} from './aiProviders'
import {mentionedItems} from './aiReferences'
import {aiSession} from './aiSettings'
import {useThreads} from './aiThreads'
import {useDesk} from './desk'
import {ghpmCommand, issueDraft} from './ghpm'
import {Markdown} from './ProjectPanels'
import {Busy, Failure, ItemIcon} from './ui'
import './assistant.css'

type Chat = ReturnType<typeof useThreads>

function Transcript({chat}: {chat: Chat}) {
  const {p, copy, setModal, openItem, add} = useDesk()
  const {thread, context, stale, selectedItem, canComment} = chat
  const {lines = [], pending, partial, review, error} = thread
  const last = lines.at(-1)
  const reply = last?.role === 'assistant' ? last.text : ''
  const request = lines.at(-2)
  const command = request?.role === 'user' ? ghpmCommand(request.text) : undefined
  const issue = command?.id === 'ghpm-issue' ? issueDraft(reply) : undefined
  const log = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const shared = useMemo(() => {
    if (stale || !context) return []
    const ids = new Set(context.itemIds)
    return p.items.filter((i) => ids.has(i.id))
  }, [context, p, stale])
  const sources = useMemo(() => mentionedItems(reply, shared), [reply, shared])
  const work = command?.id === 'ghpm-work'
  const explicit = work && command.argument.includes('#')
  const targets = explicit ? mentionedItems(command.argument, shared) : []
  const comment = explicit
    ? targets.length === 1
      ? targets[0]
      : undefined
    : canComment
      ? selectedItem
      : undefined

  useEffect(() => {
    const el = log.current
    if (el && follow.current) el.scrollTop = el.scrollHeight
  }, [partial, pending, last, error])
  if (!pending && !lines.length && !error) return null
  return (
    <div
      className="aiTranscript"
      ref={log}
      onScroll={(e) => {
        const el = e.currentTarget
        follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 32
      }}
    >
      {lines.map((line, i) =>
        line.role === 'user' ? (
          <div key={i} className="aiQuestion promptCopy">
            {line.text}
          </div>
        ) : (
          <Markdown key={i}>{line.text}</Markdown>
        ),
      )}
      {pending && (
        <>
          {pending !== last?.text && <div className="aiQuestion promptCopy">{pending}</div>}
          {partial && <Markdown>{partial}</Markdown>}
          <span className="pp-row caption" role="status">
            <Spinner size="small" /> Generating…
          </span>
        </>
      )}
      {reply && !pending && (
        <>
          {!!sources.length && (
            <details className="aiReferences" open={sources.length === 1}>
              <summary className="caption">
                {sources.length} referenced {sources.length === 1 ? 'item' : 'items'}
              </summary>
              {sources.map((item) => (
                <button key={item.id} className="choice" onClick={() => openItem(item)}>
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
              <Button size="small" onClick={() => add({mode: 'issue', issueDraft: issue})}>
                Review issue
              </Button>
            )}
            {!issue && p.canUpdate && comment && (
              <Button size="small" onClick={() => openItem(comment, reply)}>
                {work ? 'Review plan for #' + comment.number : 'Review comment'}
              </Button>
            )}
            {!issue && !stale && p.canUpdate && !p.template && (
              <Button size="small" onClick={() => setModal({type: 'update', draft: reply})}>
                Review status update
              </Button>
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
          <Button size="small" onClick={() => setModal({type: 'aiReview'})}>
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
    </div>
  )
}

function History({chat, back}: {chat: Chat; back: () => void}) {
  const {prompt} = useDesk()
  const list = chat.threads.filter((t) => t.title)
  return (
    <div className="aiHistory">
      {!list.length && <div className="hint">No chats in this project yet.</div>}
      {list.map((t) => (
        <div className="pp-row" key={t.id}>
          <button
            className="choice grow"
            aria-current={chat.thread.id === t.id}
            onClick={() => {
              chat.select(t.id)
              back()
            }}
          >
            {t.pending ? <Spinner size="small" /> : <CommentAiIcon />}
            <span className="truncate">{t.title}</span>
            {t.unread && <span className="aiDot" aria-label="Unread" />}
          </button>
          <IconButton
            aria-label="Delete chat"
            size="small"
            icon={TrashIcon}
            variant="invisible"
            disabled={!!t.pending}
            onClick={() =>
              prompt({
                title: 'Delete chat?',
                label: 'Delete chat',
                danger: true,
                text: t.title,
                accept: () => chat.remove(t.id),
              })
            }
          />
        </div>
      ))}
    </div>
  )
}

function RecentChats({chat}: {chat: Chat}) {
  const recent = chat.threads.slice(0, 3)
  if (recent.length < 2) return null
  if (!recent.includes(chat.thread)) recent[2] = chat.thread
  return (
    <div className="aiTabs" role="group" aria-label="Recent chats">
      {recent.map((t) => (
        <button
          key={t.id}
          className="choice grow"
          aria-pressed={t.id === chat.thread.id}
          title={t.title || 'New chat'}
          onClick={() => chat.select(t.id)}
        >
          {t.pending ? <Spinner size="small" /> : t.unread && <span className="aiDot" aria-label="Unread" />}
          <span className="truncate">{t.title || 'New chat'}</span>
        </button>
      ))}
    </div>
  )
}

export function Assistant() {
  const {aiOpen, setAIOpen, openAI, modal, setModal, page, drawer, view, selected, items, picker} = useDesk()
  const config = aiSession()
  const available = page === 'project' && !drawer && !picker
  const open = available && aiOpen
  const [history, setHistory] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const chat = useThreads(open)
  const {context, thread, update, start, canManage, loading, stale} = chat
  const busy = chat.threads.some((t) => t.pending)
  const unread = chat.threads.some((t) => t.unread)
  const launcher = useRef<HTMLButtonElement>(null)
  const close = () => setModal(undefined)
  function minimize() {
    setAIOpen(false)
    launcher.current?.focus()
  }
  function newChat() {
    start()
    setHistory(false)
  }
  useEffect(() => {
    if (open && thread.unread && !history) update({unread: false})
  }, [open, thread.unread, history])
  const canAsk = context && (context.count > 0 || canManage)
  const scopeSize = selected.length || items.length
  return (
    <>
      {available && (
        <button
          type="button"
          className="aiLauncher"
          ref={launcher}
          aria-label={open ? 'Minimize chat' : 'Ask AI'}
          title={open ? 'Minimize chat (⌘ J)' : 'Ask AI (⌘ J)'}
          aria-expanded={open}
          onClick={open ? minimize : openAI}
        >
          {open ? (
            <ChevronDownIcon size={20} />
          ) : busy ? (
            <Spinner size="small" />
          ) : (
            <CommentAiIcon size={20} />
          )}
          {!open && unread && <span className="aiDot" aria-label="Unread" />}
        </button>
      )}
      {open && context && (
        <section
          className="floating aiPanel"
          data-expanded={expanded}
          role="dialog"
          aria-label="Ask AI"
          aria-modal="false"
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
            e.preventDefault()
            if (history) setHistory(false)
            else minimize()
          }}
        >
          <header className="popupHead">
            {history && (
              <IconButton
                aria-label="Back to chat"
                icon={ArrowLeftIcon}
                size="small"
                variant="invisible"
                onClick={() => setHistory(false)}
              />
            )}
            <strong className="grow truncate">
              {!config ? 'Project skills' : history ? 'Chat history' : 'Ask AI'}
            </strong>
            {config && !history && (
              <IconButton
                aria-label="Chat history"
                icon={HistoryIcon}
                size="small"
                variant="invisible"
                onClick={() => setHistory(true)}
              />
            )}
            {config && (
              <IconButton
                aria-label="New chat"
                icon={PlusIcon}
                size="small"
                variant="invisible"
                onClick={newChat}
              />
            )}
            <IconButton
              aria-label={expanded ? 'Restore chat size' : 'Expand chat'}
              size="small"
              variant="invisible"
              icon={expanded ? ScreenNormalIcon : ScreenFullIcon}
              onClick={() => setExpanded(!expanded)}
            />
            <IconButton
              aria-label="AI settings"
              icon={GearIcon}
              size="small"
              variant="invisible"
              onClick={() => setModal({type: 'aiSettings'})}
            />
          </header>
          {config && !history && <RecentChats chat={chat} />}
          {!config ? (
            <>
              <div className="hint">Run on this device or open AI settings to connect a model.</div>
              <AIComposer chat={chat} />
            </>
          ) : history ? (
            <History chat={chat} back={() => setHistory(false)} />
          ) : loading ? (
            <Busy text="Opening chat…" />
          ) : (
            <>
              {!stale && (
                <details className="aiContext" key={'context-' + thread.id}>
                  <summary className="caption truncate" title="Preview project data">
                    {view.name} ·{' '}
                    {context.count < scopeSize ? `${context.count} of ${scopeSize}` : context.count}{' '}
                    {selected.length ? 'selected ' : ''}
                    {scopeSize === 1 ? 'item' : 'items'}
                    {context.total < scopeSize && ' · ' + (scopeSize - context.total) + ' hidden'}
                    {context.count < context.total && ' · partial snapshot'}
                    {chat.selectedItem?.number && ' · #' + chat.selectedItem.number}
                  </summary>
                  <p className="caption promptCopy">
                    Shared with {new URL(config.baseURL).host} when you ask.
                  </p>
                  <textarea
                    className="input"
                    rows={5}
                    readOnly
                    aria-label="Project data"
                    value={context.text}
                  />
                </details>
              )}
              <Transcript chat={chat} key={thread.id} />
              {stale && !thread.pending ? (
                <div className="aiChanged">
                  <span className="caption">This chat used different project data or settings.</span>
                  <Button size="small" onClick={newChat}>
                    Use current items
                  </Button>
                </div>
              ) : (
                <>
                  {!canAsk && !thread.pending && (
                    <div className="hint">No items to share. Adjust the filter or selection.</div>
                  )}
                  <AIComposer
                    key={'input-' + thread.id}
                    chat={chat}
                    model={canAsk || thread.pending ? (listedModel(config)?.name ?? config.model) : undefined}
                  />
                </>
              )}
            </>
          )}
        </section>
      )}
      {modal?.type === 'aiSettings' && (
        <AISettingsDialog close={close} reset={chat.reset} setup={!!modal.ask} busy={busy} />
      )}
      {modal?.type === 'aiReview' && thread.review && (
        <AIReviewDialog
          close={close}
          stale={!!stale}
          plan={thread.review}
          done={(error) => {
            update({error, review: undefined})
            if (!error) {
              newChat()
              setAIOpen(false)
            }
          }}
        />
      )}
    </>
  )
}
