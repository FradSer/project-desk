import {afterEach, expect, mock, spyOn, test} from 'bun:test'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import * as runtime from 'mygo-runtime'
import {Desktop} from './mygo'
import * as read from './githubRead'
import * as storage from './project'
import {sample} from './demo'
import {useSession} from './workspace'
import {access, graphql} from './bridge'

afterEach(() => mock.restore())

const target = {owner: 'example', number: 42}

function setup() {
  spyOn(runtime, 'isMyGo').mockReturnValue(true)
  spyOn(storage, 'remember').mockImplementation(() => {})
  const switchAccount = spyOn(Desktop, 'useToken').mockResolvedValue(undefined)
  const load = spyOn(read, 'loadProject').mockResolvedValue({...sample(), ...target, id: 'connected'})
  let session!: ReturnType<typeof useSession>
  function Probe() {
    session = useSession()
    return null
  }
  renderToStaticMarkup(createElement(Probe))
  return {session, load, switchAccount}
}

test('a repeated connection and refresh cannot leave the old project editable after switching accounts', async () => {
  const {session, load} = setup()
  await session.connect(target)
  load.mockRejectedValueOnce(new Error('No access'))
  const first = session.connect(target, 'test')
  const repeat = session.connect(target)
  await Promise.all([first, repeat, session.refresh()])
  expect(load).toHaveBeenCalledTimes(2)
  await session.commit((p, remote) => {
    expect(p.id).toBe('demo')
    expect(remote).toBeFalse()
  })
})

test('opening the sample cancels a pending read and serializes credential changes', async () => {
  const {session, load, switchAccount} = setup()
  const changing = session.connect(target, 'test')
  session.showSample()
  const repeat = session.connect(target, '')
  expect(await Promise.all([changing, repeat])).toEqual([false, false])
  expect(switchAccount).toHaveBeenCalledTimes(1)
  expect(load).not.toHaveBeenCalled()

  const pending = session.connect(target)
  session.showSample()
  const retry = session.connect(target)
  expect(await Promise.all([pending, retry])).toEqual([false, true])
})

test('an edit supersedes one shared refresh and its late result cannot replace the edit', async () => {
  const {session, load} = setup()
  await session.connect(target)
  let finish!: (p: ReturnType<typeof sample>) => void
  load.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
  const pending = session.refresh()
  await session.refresh()
  expect(load).toHaveBeenCalledTimes(2)
  await session.commit((p) => { p.title = 'Saved' }, {local: true})
  finish({...sample(), id: 'stale'})
  await pending
  await session.commit((p) => {
    expect(p.id).toBe('connected')
    expect(p.title).toBe('Saved')
  }, {local: true})
})

test('switching projects and starting another write are blocked until the pending write finishes', async () => {
  const {session, load} = setup()
  await session.connect(target)
  let finish!: () => void
  const pending = session.commit(() => new Promise<void>((resolve) => (finish = resolve)), {local: true})
  session.showSample()
  await session.refresh()
  await expect(session.connect(target)).rejects.toThrow('edit to finish')
  await expect(session.commit(() => {})).rejects.toThrow('operation to finish')
  expect(load).toHaveBeenCalledTimes(1)
  finish()
  await pending
  await session.commit((p, remote) => {
    expect(p.id).toBe('connected')
    expect(remote).toBeTrue()
  }, {local: true})
})

test('a reviewed edit rechecks token scope even when GitHub still reports viewerCanUpdate', async () => {
  const {session, load} = setup()
  await session.connect(target)
  const before = access
  const call = spyOn(Desktop, 'graphQL').mockResolvedValue({access: 'read', body: '{"data":{}}'})
  const edit = mock(() => {})
  try {
    load.mockImplementationOnce(async () => {
      await graphql('query { viewer { id } }')
      return {...sample(), ...target, id: 'connected', canUpdate: true}
    })
    await expect(session.commit(edit, {refreshFirst: true})).rejects.toThrow('read-only')
    expect(edit).not.toHaveBeenCalled()
  } finally {
    call.mockResolvedValue({access: before, body: '{"data":{}}'})
    await graphql('query { viewer { id } }')
  }
})
