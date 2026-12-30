import {useEffect, useMemo, useRef, useState} from 'react'
import {planChanges} from './aiActions'
import type {AIChat, ChatLine} from './aiChat'
import {buildAIContext} from './aiContext'
import {aiSession} from './aiSettings'
import {useDesk} from './desk'
import {localId, message, remember, stored} from './project'

type Summary = {id: string; title: string}
type Thread = Summary & {
  question?: string
  lines?: ChatLine[]
  pending?: string
  partial?: string
  unread?: boolean
  error?: string
  review?: ReturnType<typeof planChanges>
  scope?: string
  readOnly?: boolean
}
const prefix = 'desk:ai:chats:'
const empty = (): Thread => ({id: localId(), title: ''})
type Session = {scope: string; ready: Promise<AIChat>}
// A workspace can remount while Pi is still committing the previous writer's cancellation.
const closing = new Map<string, Promise<void>>()

function initial(key: string): Thread[] {
  const saved = aiSession()?.keepChat ? stored<Summary[]>(key, []) : []
  return saved.length ? saved.map(({id, title}) => ({id, title})) : [empty()]
}

async function erase(id: string) {
  await closing.get(id)
  const {IndexedDbStorage} = await import('@earendil-works/pi-durable/storage/indexeddb')
  await IndexedDbStorage.delete(prefix + id)
}

// Keep Pi sessions alive while minimized. A thread owns one harness and one cancellation signal.
export function useThreads(visible: boolean) {
  const {
    base,
    p,
    view,
    visibleItems: items,
    selected,
    slice,
    expanded,
    collapsed,
    table,
    setNotice,
  } = useDesk()
  const key = prefix + base
  const config = aiSession()
  const [threads, setThreads] = useState(() => initial(key))
  const [id, choose] = useState(threads[0].id)
  const thread = threads.find((t) => t.id === id) ?? threads[0]
  const sessions = useRef(new Map<string, Session>()).current
  const requests = useRef(new Map<string, AbortController>()).current
  const viewing = useRef('')
  viewing.current = visible ? id : ''
  const canManage = !!config?.tools && p.canUpdate
  const context = useMemo(
    () => (visible ? buildAIContext(p, view, items, selected, canManage, table?.order) : undefined),
    [visible, p, view, items, selected, canManage, table?.order],
  )
  const scope = useMemo(
    () =>
      context &&
      JSON.stringify([
        base,
        view.id,
        context.itemIds,
        context.text,
        canManage,
        config?.provider ?? 'custom',
        config?.baseURL,
        config?.model,
      ]),
    [context, base, view.id, canManage, config],
  )
  const stale = thread.readOnly || (!!thread.scope && thread.scope !== scope)
  const selectedItem =
    !stale && selected.length === 1 && context?.count === 1
      ? items.find((item) => item.id === context.itemIds[0])
      : undefined
  const recheck = thread.readOnly && thread.scope !== scope
  const loading = !!thread.title && (!thread.lines || recheck) && !thread.pending && !thread.error

  function update(change: Partial<Thread>) {
    setThreads((list) => list.map((t) => (t.id === id ? {...t, ...change} : t)))
  }

  function saveIndex(list: Thread[]) {
    if (!config?.keepChat) return
    const saved = list.filter((t) => t.title).map(({id, title}) => ({id, title}))
    remember(key, saved.length ? saved : undefined)
  }

  function connect() {
    let session = sessions.get(id)
    if (!session) {
      if (!config || !context || !scope) throw Error('Open AI settings first.')
      const selection = JSON.stringify([base, view.id, context.itemIds])
      const ready = Promise.all([import('./aiChat'), closing.get(id)]).then(([{openChat}]) =>
        openChat(config, context.text, prefix + id, canManage, selection),
      )
      // A minimized chat can reopen on another selection while Pi is still loading.
      session = {scope, ready}
      sessions.set(id, session)
    }
    return session
  }

  useEffect(() => {
    if (!visible || !loading || !config) return
    const session = connect()
    let disposed = false
    session.ready
      .then(async (chat) => {
        // A saved thread may first open on a different view. Recheck when the user returns.
        if (disposed) return
        if (chat.readOnly) await release(id)
        if (disposed) return
        update({lines: [...chat.history], readOnly: chat.readOnly, scope: session.scope})
      })
      .catch(() => {
        if (disposed) return
        sessions.delete(id)
        update({error: 'Could not open this chat. Try a new chat or check AI settings.', readOnly: true})
      })
    return () => {
      disposed = true
    }
  }, [visible, id, loading, config, scope, thread.scope])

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

  function select(target: string) {
    choose(target)
    setThreads((list) => list.map((t) => (t.id === target ? {...t, unread: false} : t)))
  }
  function start() {
    const blank = threads.find((t) => !t.title)
    if (blank) return select(blank.id)
    const next = empty()
    setThreads((list) => [next, ...list])
    choose(next.id)
  }
  async function remove(target: string) {
    const remaining = threads.filter((t) => t.id !== target)
    if (!remaining.length) remaining.push(empty())
    saveIndex(remaining)
    try {
      await release(target)
      if (config?.keepChat) await erase(target)
    } catch (error) {
      saveIndex(threads)
      throw error
    }
    setThreads((list) => (list.length === 1 ? remaining : list.filter((t) => t.id !== target)))
    if (target === id) choose(remaining[0].id)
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
      const list = initial(key)
      setThreads(list)
      choose(list[0].id)
    }
  }

  async function ask(skill?: string) {
    const q = thread.question?.trim()
    if (!q || !context || loading || stale || requests.has(id)) return
    const title = thread.title || skill || q.slice(0, 80)
    const next = (list: Thread[]) => [
      {...thread, title, pending: q, question: '', partial: '', error: '', review: undefined, scope},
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
        (changes) => {
          review = planChanges(p, view, context, changes, {selected, slice, expanded, collapsed})
        },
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
      update({pending: '', partial: '', lines: chat && [...chat.history], unread: viewing.current !== id})
    }
  }

  return {
    threads,
    thread,
    context,
    selectedItem,
    canComment: p.canUpdate && (selectedItem?.kind === 'Issue' || selectedItem?.kind === 'PullRequest'),
    canManage,
    stale,
    loading,
    update,
    start,
    select,
    remove,
    reset,
    ask,
    stop: () => requests.get(id)?.abort(),
  }
}
