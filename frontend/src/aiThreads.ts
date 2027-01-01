import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react'
import {planChanges} from './aiActions'
import type {AIChat, ChatLine} from './aiChat'
import {buildAIContext, projectContext, sameSource, type ChatSource} from './aiContext'
import {aiSession} from './aiSettings'
import {useDesk} from './desk'
import type {ChatEntry} from './panels'
import type {Item} from './model'
import {localId, message, remember, stored} from './project'

type Summary = {id: string; title: string; itemId?: string; updatedAt?: number}
type Thread = Summary & {
  chosen?: boolean
  description?: string
  question?: string
  lines?: ChatLine[]
  pending?: string
  partial?: string
  pendingSource?: ChatSource
  activity?: string[]
  viewOnly?: boolean
  readText?: boolean
  unread?: boolean
  error?: string
  review?: ReturnType<typeof planChanges>
  scope?: string
  readOnly?: boolean
  canManage?: boolean
}
const prefix = 'desk:ai:chats:'
const empty = (itemId?: string): Thread => ({id: localId(), title: '', itemId})
const summary = ({id, title, itemId, updatedAt}: Summary) => ({id, title, itemId, updatedAt})
type Session = {scope: string; ready: Promise<AIChat>}
// Navigation state stays in memory, outside both the history index and the model context.
type ChatViewport = {
  reading?: {top: number; block: number; inset: number}
  cursor?: Pick<HTMLTextAreaElement, 'selectionStart' | 'selectionEnd' | 'selectionDirection' | 'scrollTop'>
}
export type Skill = {name: string; prompt: string}
// A workspace can remount while Pi is still committing the previous writer's cancellation.
const closing = new Map<string, Promise<void>>()

function initial(key: string): Thread[] {
  const saved = aiSession()?.keepChat ? stored<Summary[]>(key, []) : []
  return saved.map(summary)
}

// Settings can reopen the history store. Keep unsent text in its own scope,
// without copying a conversation or its description opt-in to a new provider.
export function restoreDrafts(saved: Thread[], previous: Thread[], moved?: Map<string, string>) {
  const drafts = previous
    .filter((t) => t.question)
    .map((t) => {
      const draft = {...empty(t.itemId), question: t.question, chosen: t.chosen}
      moved?.set(t.id, draft.id)
      return draft
    })
  const keep = new Set(previous.filter((t) => t.chosen && !t.question).map((t) => t.id))
  return [...drafts, ...saved.map((t) => (keep.has(t.id) ? {...t, chosen: true} : t))]
}

// Each mounted panel keeps its own chat. A new panel (or a deleted chat)
// falls back to the last conversation the user viewed in this scope.
export function currentThread(threads: Thread[], itemId?: string, threadId?: string) {
  return (
    (threadId ? threads.find((t) => t.id === threadId && t.itemId === itemId) : undefined) ??
    threads.find((t) => t.itemId === itemId && t.chosen) ??
    threads.find((t) => t.itemId === itemId)
  )
}

// Tab order follows the user, independently of history's most recent message.
export function setTabOpen(ids: string[], id: string, open: boolean) {
  if (ids.includes(id) === open) return ids
  return open ? [...ids, id] : ids.filter((tab) => tab !== id)
}

export function chooseThread(threads: Thread[], target: Thread) {
  const list = threads.some((t) => t.id === target.id) ? threads : [target, ...threads]
  return list.map((t) => {
    if (t.id === target.id) return {...t, chosen: true, unread: false}
    return t.itemId === target.itemId && t.chosen ? {...t, chosen: false} : t
  })
}

// Move unsent text to another model only on explicit request.
export function moveDraft(threads: Thread[], source: Thread) {
  if (!source.question?.trim()) return threads
  const next = {...empty(source.itemId), question: source.question}
  return chooseThread(
    threads.map((t) => (t.id === source.id ? {...t, question: ''} : t)),
    next,
  )
}

export function newThread(threads: Thread[], itemId?: string) {
  return threads.find((t) => t.itemId === itemId && !t.title && !t.question?.trim()) ?? empty(itemId)
}

export const questionLimit = 4000

// Keep quoted project text out of tab titles and the history index.
export function questionTitle(question = '') {
  const text = question.trim()
  const subject = text.split('\n').find((line) => line.trim() && !line.trimStart().startsWith('>'))
  return subject?.trim().slice(0, 80) ?? (text ? 'Quoted text' : '')
}

// Preview notes and descriptions stay local. Only the reference and title enter the draft.
export function itemQuote({number, repo, title}: Pick<Item, 'number' | 'repo' | 'title'>) {
  return number ? `${repo?.nameWithOwner ?? ''}#${number} ${title}` : title
}

// A selection, preview or file becomes editable prompt text. Nothing is sent on attach.
export function quoteDraft(draft: string, text: string, name?: string) {
  const content = text.replace(/\r\n?/g, '\n').trim()
  if (!content || /[\0\uFFFD]/.test(content)) throw Error('Choose non-empty UTF-8 text.')
  const quote = (name ? name + '\n' : '') + content.replace(/^/gm, '> ')
  const next = (draft ? draft + '\n\n' : '') + quote + '\n\n'
  if (next.length > questionLimit)
    throw Error('The combined question is over 4,000 characters. Shorten the draft or quote.')
  return next
}

// Opting in covers the saved text the user previewed, never a later edit.
export function sharedDescription(source?: ChatSource): string | undefined {
  const row = source?.text.split('\n', 2)[1]
  return row && JSON.parse(row).description
}

async function erase(id: string) {
  await closing.get(id)
  const {IndexedDbStorage} = await import('@earendil-works/pi-durable/storage/indexeddb')
  await IndexedDbStorage.delete(prefix + id)
}

// The workspace owns sessions, even after a sidebar is covered or closed.
// A given thread has only one writer and one cancellation signal.
export function useThreadStore() {
  const {base, panels, setNotice} = useDesk()
  const key = prefix + base
  const config = aiSession()
  const [threads, setThreads] = useState(() => initial(key))
  const [tabIds, setTabIds] = useState<string[]>([])
  const [panelThreads, setPanelThreads] = useState<Record<string, string>>({})
  const top = panels.at(-1)
  function selectInPanel(id: string) {
    if (top?.kind === 'ai') setPanelThreads((old) => (old[top.id] === id ? old : {...old, [top.id]: id}))
  }
  function select(target: Thread) {
    selectInPanel(target.id)
    setThreads((list) => chooseThread(list, target))
  }
  function showTab(id: string, open: boolean) {
    setTabIds((ids) => setTabOpen(ids, id, open))
  }
  const tabs = useMemo(() => {
    const byId = new Map(threads.map((t) => [t.id, t]))
    return tabIds.flatMap((id) => byId.get(id) ?? [])
  }, [threads, tabIds])
  const [custom, setCustom] = useState(() => stored<Skill[]>(base + ':skills', []))
  function saveSkills(skills: Skill[]) {
    remember(base + ':skills', skills)
    setCustom(skills)
  }
  const sessions = useRef(new Map<string, Session>()).current
  const requests = useRef(new Map<string, AbortController>()).current
  const viewing = useRef('')
  const viewports = useRef(new Map<string, ChatViewport>()).current
  const active = top?.kind === 'ai' && !top.history ? top : undefined
  const visible = active && currentThread(threads, active.itemId, panelThreads[active.id])
  useLayoutEffect(() => {
    viewing.current = visible?.id ?? ''
    if (active && visible && (panelThreads[active.id] !== visible.id || !visible.chosen || visible.unread))
      select(visible)
  }, [active, visible?.id, visible?.chosen, visible?.unread, panelThreads])
  useEffect(() => {
    setPanelThreads((old) => {
      const ids = Object.keys(old)
      const open = ids.filter((id) => panels.some((entry) => entry.id === id))
      return open.length === ids.length ? old : Object.fromEntries(open.map((id) => [id, old[id]]))
    })
  }, [panels])
  useEffect(() => {
    setThreads((list) =>
      list.map((t) => (t.description || t.readText ? {...t, description: undefined, readText: false} : t)),
    )
  }, [config?.provider, config?.baseURL, config?.model, config?.tools])
  function saveIndex(list: Thread[]) {
    if (!config?.keepChat) return
    const saved = list.filter((t) => t.title).map(summary)
    remember(key, saved.length ? saved : undefined)
  }

  async function release(target: string) {
    requests.get(target)?.abort()
    const session = sessions.get(target)
    if (!session) return closing.get(target)
    sessions.delete(target)
    const done = session.ready.then(
      (chat) => chat.close(),
      () => {},
    )
    closing.set(target, done)
    try {
      await done
    } finally {
      if (closing.get(target) === done) closing.delete(target)
    }
  }
  const closeAll = () => Promise.all([...sessions.keys()].map(release))
  useEffect(
    () => () => {
      closeAll().catch(() => setNotice('Could not close the AI chat.'))
    },
    [],
  )

  async function remove(target: string) {
    const remaining = threads.filter((t) => t.id !== target)
    await release(target)
    if (config?.keepChat && threads.some((t) => t.id === target && t.title)) {
      saveIndex(remaining)
      try {
        await erase(target)
      } catch (error) {
        saveIndex(threads)
        throw error
      }
    }
    viewports.delete(target)
    showTab(target, false)
    setThreads((list) => list.filter((t) => t.id !== target))
  }
  async function reset(forget: boolean, apply: () => Promise<void>) {
    if (!forget) await apply()
    try {
      await closeAll()
      if (!forget) return
      const keys = Object.keys(localStorage).filter((k) => k.startsWith(prefix))
      const ids = new Set(keys.flatMap((name) => stored<Summary[]>(name, []).map((t) => t.id)))
      // A failed localStorage write must not leave an unlisted chat behind.
      if (typeof globalThis.indexedDB?.databases === 'function') {
        for (const db of await indexedDB.databases())
          if (db.name?.startsWith(prefix)) ids.add(db.name.slice(prefix.length))
      }
      for (const id of ids) await erase(id)
      for (const name of keys) remember(name, undefined)
      await apply()
    } finally {
      viewports.clear()
      const saved = initial(key)
      const moved = new Map<string, string>()
      const restored = aiSession() ? restoreDrafts(saved, threads, moved) : saved
      const nextId = (id: string) => moved.get(id) ?? id
      const available = new Set(restored.map((t) => t.id))
      setThreads(restored)
      setTabIds((ids) => ids.map(nextId).filter((id) => available.has(id)))
      setPanelThreads((old) => Object.fromEntries(Object.entries(old).map(([key, id]) => [key, nextId(id)])))
    }
  }
  return {
    threads,
    tabs,
    panelThreads,
    continueDraft(thread: Thread) {
      const list = moveDraft(threads, thread)
      const target = currentThread(list, thread.itemId)
      if (target) selectInPanel(target.id)
      setThreads(list)
    },
    select,
    showTab,
    setThreads,
    sessions,
    requests,
    viewing,
    viewports,
    saveIndex,
    release,
    remove,
    reset,
    custom,
    saveSkills,
  }
}

export type ThreadStore = ReturnType<typeof useThreadStore>

export function useThreads(store: ThreadStore, entry: ChatEntry, active: boolean) {
  const {itemId} = entry
  const {
    base,
    p,
    live,
    refresh,
    view,
    visibleItems,
    selected: selection,
    slice,
    expanded,
    collapsed,
    table,
  } = useDesk()
  const {threads, select, setThreads, sessions, requests, viewing, saveIndex, release} = store
  const config = aiSession()
  const current = currentThread(threads, itemId, store.panelThreads[entry.id])
  const thread = useMemo(() => current ?? empty(itemId), [current, itemId])
  const {id} = thread
  const viewport = useMemo<ChatViewport>(() => store.viewports.get(id) ?? {}, [store.viewports, id])
  useLayoutEffect(() => {
    if (active && current) store.viewports.set(id, viewport)
  }, [active, current?.id, store.viewports, id, viewport])

  const selected = itemId ? [itemId] : selection
  // An explicitly opened issue may come from an agent result outside the current filter.
  // Its chat still shares just that item. Edits below require a visible row.
  const items = itemId ? p.items : visibleItems
  const lastSource = thread.pendingSource ?? thread.lines?.at(-1)?.source
  const body = itemId && items.find((i) => i.id === itemId)?.body
  const includeDescription = !!body && (thread.description ?? sharedDescription(lastSource)) === body
  const projectAccess = !!config?.tools && p.canUpdate
  const offscreen = !!itemId && !visibleItems.some((i) => i.id === itemId)
  const canManage = projectAccess && !offscreen && thread.canManage !== false
  const canSearch = !!config?.tools && !itemId && selection.length === 0
  const projectWide = canSearch && !thread.viewOnly
  const context = useMemo(() => {
    if (projectWide) return projectContext(p, view)
    const target = itemId ? {itemId, includeDescription} : selection
    return buildAIContext(p, view, items, target, canManage, table?.order)
  }, [p, view, items, selection, itemId, includeDescription, canManage, table?.order, projectWide])
  const scope = JSON.stringify([
    base,
    itemId,
    projectAccess,
    config?.tools,
    config?.provider ?? 'custom',
    config?.baseURL,
    config?.model,
  ])
  const source: ChatSource = {
    text: context.text,
    itemIds: context.itemIds,
    viewId: view.id,
    viewName: view.name,
    selected: selected.length === 1 ? selected[0] : undefined,
    ...(projectWide && {projectWide: true}),
    ...(itemId && {offscreen}),
  }
  // Project proposals are bound to retrieved IDs. Focused proposals also
  // require the exact view and selection that were shared.
  const readOnly = !!thread.readOnly || (!!thread.scope && thread.scope !== scope)
  const stale = readOnly || (!(projectWide && lastSource?.projectWide) && !sameSource(lastSource, source))
  const canAsk = projectWide || context.count > 0 || (!itemId && (canManage || !!thread.lines?.length))
  const visibleItem =
    selected.length === 1 && context.count === 1
      ? items.find((item) => item.id === context.itemIds[0])
      : undefined
  const selectedItem = readOnly ? undefined : visibleItem
  const recheck = thread.readOnly && thread.scope !== scope
  const loading = !!thread.title && (!thread.lines || recheck) && !thread.pending && !thread.error

  function update(change: Partial<Thread>) {
    setThreads((list) =>
      current ? list.map((t) => (t.id === id ? {...t, ...change} : t)) : [{...thread, ...change}, ...list],
    )
  }
  function start() {
    if (current) select(newThread(threads, itemId))
  }

  function connect() {
    let session = sessions.get(id)
    if (!session) {
      if (!config) throw Error('Open AI settings first.')
      const ready = Promise.all([import('./aiChat'), closing.get(id)]).then(([{openChat}]) =>
        openChat(config, context.text, prefix + id, projectAccess, {base, itemId}),
      )
      // A minimized chat can reopen with other settings while Pi is still loading.
      session = {scope, ready}
      sessions.set(id, session)
    }
    return session
  }

  useEffect(() => {
    if (!active || !loading || !config) return
    const session = connect()
    let disposed = false
    session.ready
      .then(async (chat) => {
        // Recheck saved settings when the original model or permissions return.
        if (disposed) return
        if (chat.readOnly) await release(id)
        if (disposed) return
        update({
          lines: [...chat.history],
          readOnly: chat.readOnly,
          canManage: chat.canManage,
          scope: session.scope,
        })
      })
      .catch(() => {
        if (disposed) return
        sessions.delete(id)
        update({error: 'Could not open this chat. Try a new chat or check AI settings.', readOnly: true})
      })
    return () => {
      disposed = true
    }
  }, [active, id, loading, config, scope, thread.scope])

  async function ask(skill?: string) {
    const q = thread.question?.trim()
    if (
      !q ||
      !canAsk ||
      context.descriptionTooLong ||
      (itemId && !selectedItem) ||
      loading ||
      readOnly ||
      requests.has(id)
    )
      return
    const title = thread.title || skill || questionTitle(q)
    const updatedAt = Date.now()
    const next = (list: Thread[]) => [
      {
        ...thread,
        title,
        updatedAt,
        pending: q,
        pendingSource: source,
        description: undefined,
        question: '',
        partial: '',
        activity: undefined,
        error: '',
        review: undefined,
        scope,
      },
      ...list.filter((t) => t.id !== id),
    ]
    // Reserve the index entry before Pi can persist project data in a separate database.
    try {
      saveIndex(next(threads))
    } catch {
      update({error: 'Could not save the chat list. Free space or turn off local history to continue.'})
      return
    }
    const controller = new AbortController()
    requests.set(id, controller)
    setThreads(next)
    let chat: AIChat | undefined
    try {
      const session = connect()
      if (session.scope !== scope) {
        update({scope: session.scope, question: q})
        return
      }
      chat = await session.ready
      controller.signal.throwIfAborted()
      let review: Thread['review']
      await chat.ask(
        q,
        (partial) => update({partial}),
        controller.signal,
        (changes, retrieved) => {
          review = planChanges(retrieved?.project ?? p, view, retrieved ?? context, changes, {
            selected,
            slice,
            expanded,
            collapsed,
          })
        },
        source,
        projectWide
          ? {
              project: p,
              view,
              visible: visibleItems,
              tableOrder: table?.order,
              viewState: {slice, expanded, collapsed},
              live,
              refresh: live ? (signal) => refresh(true, signal) : undefined,
              readText: thread.readText,
              progress: (activity) => update({activity, partial: ''}),
            }
          : undefined,
      )
      if (review && !controller.signal.aborted) update({review})
    } catch (e) {
      if (!chat) sessions.delete(id)
      const error = chat
        ? message(e)
        : 'Could not open AI chat. Check your settings or turn off local history.'
      update({question: q, error: controller.signal.aborted ? 'Stopped.' : error})
    } finally {
      requests.delete(id)
      update({
        pending: '',
        pendingSource: undefined,
        activity: undefined,
        readText: false,
        partial: '',
        lines: chat && [...chat.history],
        unread: viewing.current !== id,
      })
    }
  }

  return {
    threads,
    thread,
    context,
    items,
    selected,
    selectedItem,
    subject: itemId ? visibleItem : undefined,
    active,
    expanded: entry.expanded,
    viewport,
    continueDraft: () => store.continueDraft(thread),
    canComment: p.canUpdate && (selectedItem?.kind === 'Issue' || selectedItem?.kind === 'PullRequest'),
    canManage,
    canSearch,
    projectWide,
    includeDescription,
    canAsk,
    readOnly,
    stale,
    loading,
    update,
    start,
    select,
    remove: store.remove,
    custom: store.custom,
    saveSkills: store.saveSkills,
    ask,
    stop: () => requests.get(id)?.abort(),
  }
}
