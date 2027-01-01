import {useEffect, useRef, useState} from 'react'
import {isMyGo} from 'mygo-runtime'
import {Desktop} from './mygo'
import {access} from './bridge'
import {sample, sampleKey} from './demo'
import {loadProject} from './githubRead'
import {deleteProject, PartialWriteError} from './githubWrite'
import {githubURL, keyFor, message, prepare, remember, stored, type LocalView} from './project'
import type {Project, Target} from './model'
import type {Edit} from './actions'

export const native = isMyGo()
const lastProjectKey = 'desk:lastProject'
export const readSample = () => stored<Project | null>(sampleKey, null) ?? sample()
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

type Operation = {kind: 'connecting' | 'writing' | 'loading'; changingToken?: boolean; cancelled?: boolean}

export function useSession() {
  const [startup] = useState(() => (native ? readTarget() : null))
  const [p, setProject] = useState<Project | undefined>(() => (startup ? undefined : readSample()))
  // Only a read may be superseded. Guard synchronously, before React renders the new state.
  const active = useRef<Operation>(undefined)
  const [busy, setBusy] = useState<Operation['kind'] | undefined>(startup ? 'connecting' : undefined)
  const connecting = busy === 'connecting'
  function begin(kind: Operation['kind']) {
    const job: Operation = {kind}
    active.current = job
    setBusy(kind)
    return job
  }
  function finish(job: Operation) {
    if (active.current !== job) return
    active.current = undefined
    setBusy(undefined)
  }
  const [connectError, setConnectError] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [auto, setAuto] = useState(() => stored('desk:auto', true))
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
    if (active.current?.kind === 'connecting') return false
    if (active.current?.kind === 'writing') throw Error('Wait for the current edit to finish.')
    if (!isMyGo()) throw Error('Open Project Desk on your desktop to connect to GitHub.')
    const job = begin('connecting')
    setConnectError('')
    setError('')
    try {
      if (sessionToken !== undefined) {
        job.changingToken = true
        await Desktop.useToken(sessionToken)
        job.changingToken = false
        if (job.cancelled) return false
      }
      const next = normalize(await loadProject(target))
      if (active.current !== job) return false
      const view = next.views.find((v) => v.number === target.viewNumber)
      if (view) remember(keyFor(next) + ':last', view.id)
      remember(lastProjectKey, targetOf(next))
      setOpening((n) => n + 1)
      publish(next)
      return true
    } catch (e) {
      if (active.current === job && !job.cancelled) {
        setConnectError(message(e))
        // Avoid leaving an old owner's data editable under a different credential.
        if (!current.current || sessionToken !== undefined) publish(readSample())
      }
      return false
    } finally {
      finish(job)
    }
  }
  function showSample(reset = false) {
    const job = active.current
    if (job?.kind === 'writing') return
    // Cancel reads immediately but serialize credential changes until the native call settles.
    if (job?.changingToken) job.cancelled = true
    else if (job) finish(job)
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

  async function refresh(silent = false, signal?: AbortSignal) {
    const old = current.current
    if (!old || old.id === 'demo' || active.current || signal?.aborted) return
    const job = begin('loading')
    try {
      const next = normalize(await loadProject(targetOf(old), signal))
      if (active.current !== job || signal?.aborted) return
      if (signal && keyFor(old) !== keyFor(next)) throw Error('The active project or account changed.')
      publish(next)
      if (!silent) {
        setError('')
        setNotice('Project refreshed')
      }
      return next
    } catch (e) {
      if (active.current === job && !signal?.aborted) setError('Refresh failed. ' + message(e))
    } finally {
      finish(job)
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
    if (!old || (active.current && active.current.kind !== 'loading'))
      throw Error('Wait for the current operation to finish.')
    const remote = old.id !== 'demo'
    if (remote && !old.canUpdate && !options.local) throw Error('This project is read-only.')
    const job = begin('writing')
    setError('')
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
      finish(job)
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
  function openGitHub(href: string) {
    const url = githubURL(href)
    if (!url) return
    if (native) void handle(() => Desktop.gitHub(url))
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
    writing: busy === 'writing',
    loading: busy === 'loading',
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

export type ActiveSession = ReturnType<typeof useSession> & {p: Project}
