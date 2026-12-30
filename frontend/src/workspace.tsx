import {createContext, useContext, useEffect, useRef, useState} from 'react'
import {isMyGo} from 'mygo-runtime'
import {Desktop} from './mygo'
import {access} from './bridge'
import {sample, sampleKey} from './demo'
import {loadProject} from './githubRead'
import {deleteProject, PartialWriteError} from './githubWrite'
import {keyFor, message, prepare, remember, stored, type LocalView} from './project'
import type {Project, Target} from './model'
import type {Edit} from './actions'

export const native = isMyGo()
const lastProjectKey = 'desk:lastProject'
export const readSample = () => stored(sampleKey, sample())
function normalize(p: Project) {
  const base = keyFor(p)
  const overrides = stored<Record<string, LocalView>>(base + ':views', {})
  return prepare({...p, canUpdate: p.canUpdate && access !== 'read'}, overrides, stored(base + ':order', []))
}
export function readTarget() {
  return stored<Target | null>(lastProjectKey, null)
}
export function targetOf({owner, user, number}: Target) {
  return {owner, user, number}
}

export function useSession() {
  const [startup] = useState(() => (native ? readTarget() : null))
  const [p, setProject] = useState<Project | undefined>(() => (startup ? undefined : readSample()))
  const [connecting, setConnecting] = useState(!!startup)
  const [connectError, setConnectError] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [writing, setWriting] = useState(false)
  const [loading, setLoading] = useState(false)
  const [auto, setAuto] = useState(() => stored('desk:auto', true))
  const seq = useRef(0),
    lock = useRef(false),
    connection = useRef<{changingToken: boolean} | null>(null),
    refreshing = useRef<number | undefined>(undefined)
  const [opening, setOpening] = useState(0)
  const current = useRef(p)
  const live = !!p && p.id !== 'demo'
  function publish(project: Project) {
    current.current = project
    setProject(project)
  }
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => setNotice(''), 3100)
    return () => clearTimeout(id)
  }, [notice])

  async function connect(target: Target & {viewNumber?: number}, sessionToken?: string) {
    if (connection.current) return false
    if (lock.current) throw Error('Wait for the current edit to finish.')
    if (!isMyGo()) throw Error('Open Project Desk on your desktop to connect to GitHub.')
    const attempt = {changingToken: sessionToken !== undefined}
    connection.current = attempt
    const ticket = ++seq.current
    setConnecting(true)
    setConnectError('')
    setError('')
    setLoading(false)
    try {
      if (sessionToken !== undefined) await Desktop.useToken(sessionToken)
      attempt.changingToken = false
      if (ticket !== seq.current) return false
      const next = normalize(await loadProject(target))
      if (ticket !== seq.current) return false
      const view = next.views.find((v) => v.number === target.viewNumber)
      if (view) remember(keyFor(next) + ':last', view.id)
      remember(lastProjectKey, targetOf(next))
      setOpening((n) => n + 1)
      publish(next)
      return true
    } catch (e) {
      if (ticket === seq.current) {
        setConnectError(message(e))
        // Avoid leaving an old owner's data editable under a different credential.
        if (!current.current || sessionToken !== undefined) publish(readSample())
      }
      return false
    } finally {
      if (connection.current === attempt) {
        connection.current = null
        setConnecting(false)
      }
    }
  }
  function showSample(reset = false) {
    if (lock.current) return
    ++seq.current
    setLoading(false)
    // A pending read can be discarded. A credential switch must finish before another one begins.
    if (!connection.current?.changingToken) {
      connection.current = null
      setConnecting(false)
    }
    setConnectError('')
    setError('')
    if (reset) {
      remember(sampleKey, undefined)
      const key = keyFor(sample())
      for (const value of ['last', 'charts', 'repository']) remember(key + ':' + value, undefined)
      setOpening((n) => n + 1)
    }
    publish(readSample())
  }
  useEffect(() => {
    if (startup) void connect(startup)
  }, [])

  async function refresh(silent = false) {
    const old = current.current
    if (!old || old.id === 'demo' || lock.current || connection.current || refreshing.current === seq.current) return
    const ticket = ++seq.current
    refreshing.current = ticket
    setLoading(true)
    try {
      const next = normalize(await loadProject(targetOf(old)))
      if (ticket !== seq.current) return
      publish(next)
      if (!silent) {
        setError('')
        setNotice('Project refreshed')
      }
    } catch (e) {
      if (ticket === seq.current) setError('Refresh failed. ' + message(e))
    } finally {
      if (refreshing.current === ticket) refreshing.current = undefined
      if (ticket === seq.current) setLoading(false)
    }
  }
  useEffect(() => {
    if (!live || !auto || connecting) return
    const tick = () => {
      if (!document.hidden) void refresh(true)
    }
    const id = setInterval(tick, 120_000)
    return () => clearInterval(id)
  }, [live, auto, connecting, p?.id])
  async function commit(
    edit: Edit,
    options: {local?: boolean; refreshFirst?: boolean; forceRefresh?: boolean; deleted?: boolean} = {},
  ) {
    const old = current.current
    if (lock.current || connection.current || !old) throw Error('Wait for the current operation to finish.')
    const remote = old.id !== 'demo'
    if (remote && !old.canUpdate && !options.local) throw Error('This project is read-only.')
    lock.current = true
    ++seq.current
    setLoading(false)
    setError('')
    setWriting(true)
    let shouldRefresh = false
    try {
      const next =
        remote && options.refreshFirst ? normalize(await loadProject(targetOf(old))) : structuredClone(old)
      if (remote && !next.canUpdate && !options.local) throw Error('This project is read-only.')
      await edit(next, remote)
      if (remote && options.deleted) {
        remember(lastProjectKey, undefined)
        publish(readSample())
        setNotice('Project deleted. Open another project with ⌘ O.')
        return true
      }
      if (!remote) remember(sampleKey, next)
      if (remote && !options.local && options.forceRefresh) {
        try {
          publish(normalize(await loadProject(targetOf(next))))
        } catch (e) {
          publish(next)
          setError('Saved on GitHub. Refresh failed. ' + message(e))
        }
      } else {
        publish(next)
        shouldRefresh = remote && !options.local
      }
      return true
    } catch (e) {
      if (remote && !options.local) shouldRefresh = true
      if (e instanceof PartialWriteError) setError(e.message)
      throw e
    } finally {
      lock.current = false
      setWriting(false)
      if (shouldRefresh) void refresh(true)
    }
  }
  async function removeProject(project: Project, confirmation: string) {
    if (!live || project.id !== current.current?.id || confirmation !== project.owner + '#' + project.number)
      throw Error('Enter the exact project identifier.')
    return commit(
      async (draft) => {
        if (draft.title !== project.title)
          throw Error('The project was renamed. Check the new name before deleting it.')
        await deleteProject(draft.id)
      },
      {deleted: true},
    )
  }
  async function handle(task: () => Promise<unknown>) {
    try {
      return (await task()) !== false
    } catch (e) {
      setError(message(e))
      return false
    }
  }
  function openGitHub(url: string, embedded = false) {
    if (!url.startsWith('https://github.com/')) return
    if (native && embedded) void handle(() => Desktop.gitHub(url))
    else window.open(url, '_blank', 'noopener,noreferrer')
  }
  return {
    p,
    live,
    opening,
    connecting,
    connect,
    showSample,
    commit,
    removeProject,
    writing,
    loading,
    refresh,
    connectError,
    setConnectError,
    error,
    setError,
    notice,
    setNotice,
    handle,
    openGitHub,
    auto,
    toggleAuto: () => {
      remember('desk:auto', !auto)
      setAuto(!auto)
    },
  }
}

type Session = ReturnType<typeof useSession>
export const SessionContext = createContext<(Session & {p: Project}) | null>(null)
export const useProject = () => useContext(SessionContext)!
