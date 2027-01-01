import {afterEach, expect, mock, spyOn, test} from 'bun:test'
import * as runtime from 'mygo-runtime'
import {Desktop} from './mygo'
import * as project from './project'
import {aiSession, canReuseAIKey, chatRequest, configureAI, disconnectAI, savedAI} from './aiSettings'
import {preset, providers} from './aiProviders'

const config = {baseURL: 'https://first.example/v1', model: 'demo', keepChat: true, tools: true}
const next = {...config, baseURL: 'https://second.example/v1', tools: false}
const reset = () => mock(async (_forget: boolean, apply: () => Promise<void>) => apply())

afterEach(async () => {
  mock.restore()
  spyOn(project, 'remember').mockImplementation(() => {})
  if (aiSession()) await disconnectAI()
  mock.restore()
})

test('built-ins come before Custom and old Chat Completions settings keep their original endpoint', () => {
  expect(Object.keys(providers)).toEqual(['openai', 'anthropic', 'custom'])
  expect(savedAI()).toMatchObject(preset('openai'))
  for (const id of ['openai', 'anthropic'] as const) {
    const profile = providers[id]
    expect(preset(id).model).toBe(profile.models[0].id)
    expect(profile.models.every((m) => m.provider === id && m.baseUrl === profile.baseURL)).toBeTrue()
  }
  const read = spyOn(project, 'stored').mockReturnValue(config)
  expect(savedAI()).toEqual({...config, provider: 'custom'})
  read.mockReturnValue({...config, baseURL: providers.openai.baseURL})
  expect(savedAI().provider).toBe('custom')
  read.mockReturnValue({...config, provider: 'anthropic'})
  expect(savedAI().baseURL).toBe(providers.anthropic.baseURL)
})

test('official providers require their own endpoint and key, even if a custom URL matches', async () => {
  const save = spyOn(project, 'remember').mockImplementation(() => {})
  const send = spyOn(globalThis, 'fetch').mockResolvedValue(new Response())
  const openai = {...config, ...preset('openai'), keepChat: false}
  const claude = {...openai, ...preset('anthropic')}
  await expect(configureAI(openai, '')).rejects.toThrow('OpenAI API key')
  await expect(configureAI({...openai, baseURL: config.baseURL}, 'fixture')).rejects.toThrow(
    'provider address',
  )
  expect(save).not.toHaveBeenCalled()
  await configureAI(openai, 'provider-fixture')
  expect(canReuseAIKey(openai.baseURL, 'openai')).toBeTrue()
  expect(canReuseAIKey(openai.baseURL, 'custom')).toBeFalse()
  await expect(configureAI(claude, '')).rejects.toThrow('Anthropic API key')
  await expect(chatRequest(openai.baseURL, {}, 'custom')).rejects.toThrow('Check AI settings')
  await expect(chatRequest(claude.baseURL, {}, 'anthropic')).rejects.toThrow('Check AI settings')
  expect(send).not.toHaveBeenCalled()
  await configureAI({...openai, model: 'another-id'}, '')
  expect(aiSession()?.hasKey).toBeTrue()
  await configureAI({...openai, provider: 'custom'}, '')
  await chatRequest(openai.baseURL, {}, 'custom')
  expect(new Headers(send.mock.calls[0][1]?.headers).has('Authorization')).toBeFalse()
  expect(JSON.stringify(save.mock.calls)).not.toContain('provider-fixture')
})

test('the desktop receives an explicit provider and only rebinds for the same endpoint on key rotation', async () => {
  spyOn(project, 'remember').mockImplementation(() => {})
  spyOn(runtime, 'isMyGo').mockReturnValue(true)
  const bind = spyOn(Desktop, 'configureAI').mockResolvedValue(undefined)
  const openai = {...config, ...preset('openai'), keepChat: false}
  const claude = {...openai, ...preset('anthropic')}
  await configureAI(openai, 'first')
  await configureAI({...openai, model: 'another-model'}, '')
  await configureAI(openai, 'rotated')
  await configureAI(claude, 'second')
  await disconnectAI()
  expect(bind.mock.calls).toEqual([
    ['openai', openai.baseURL, 'first'],
    ['openai', openai.baseURL, 'rotated'],
    ['anthropic', claude.baseURL, 'second'],
    ['', '', ''],
  ])
})

test('failed saves leave requests on the previous provider and key', async () => {
  const save = spyOn(project, 'remember').mockImplementation(() => {})
  const send = spyOn(globalThis, 'fetch').mockResolvedValue(new Response())
  await configureAI(config, 'old-key')
  save.mockImplementationOnce(() => {
    throw Error('Storage full')
  })
  await expect(configureAI(next, 'new-key', reset())).rejects.toThrow('Storage full')
  expect(aiSession()).toEqual({...config, hasKey: true})
  await expect(chatRequest(next.baseURL, {})).rejects.toThrow('Check AI settings')
  await chatRequest(config.baseURL, {})
  expect(new Headers(send.mock.calls[0][1]?.headers).get('Authorization')).toBe('Bearer old-key')
  await configureAI(next, 'new-key', reset())
  await chatRequest(next.baseURL, {})
  expect(new Headers(send.mock.calls[1][1]?.headers).get('Authorization')).toBe('Bearer new-key')
})

test('a rejected native configuration restores the saved settings without storing a key', async () => {
  const save = spyOn(project, 'remember').mockImplementation(() => {})
  spyOn(runtime, 'isMyGo').mockReturnValue(true)
  const bind = spyOn(Desktop, 'configureAI').mockResolvedValue(undefined)
  await configureAI(config, 'old-key')
  spyOn(project, 'stored').mockReturnValue(config)
  bind.mockRejectedValueOnce(Error('Not available'))
  await expect(configureAI(next, 'new-key', reset())).rejects.toThrow('Not available')
  expect(save.mock.calls.at(-1)).toEqual(['desk:ai', config])
  expect(aiSession()).toEqual({...config, hasKey: true})
})

for (const action of ['disable history', 'disconnect']) {
  test(action + ' retries deletion after either cleanup or settings storage fails', async () => {
    const save = spyOn(project, 'remember').mockImplementation(() => {})
    await configureAI(config, 'old-key')
    const clear = reset()
    const change = () =>
      action === 'disconnect' ? disconnectAI(clear) : configureAI({...config, keepChat: false}, '', clear)
    clear.mockRejectedValueOnce(Error('Blocked'))
    await expect(change()).rejects.toThrow('Blocked')
    expect(aiSession()).toEqual({...config, hasKey: true})
    save.mockImplementationOnce(() => {
      throw Error('Storage unavailable')
    })
    await expect(change()).rejects.toThrow('Storage unavailable')
    expect(aiSession()).toEqual({...config, hasKey: true})
    await change()
    expect(clear.mock.calls.map(([forget]) => forget)).toEqual([true, true])
    expect(aiSession()).toEqual(
      action === 'disconnect' ? undefined : {...config, keepChat: false, hasKey: true},
    )
  })
}

test('history saved before restart must be cleared before applying new settings', async () => {
  spyOn(project, 'stored').mockReturnValue(config)
  const save = spyOn(project, 'remember').mockImplementation(() => {})
  await configureAI({...next, keepChat: false}, '', async (forget, apply) => {
    expect(forget).toBeTrue()
    expect(save).toHaveBeenCalledWith('desk:ai', {...next, keepChat: false})
    expect(aiSession()).toBeUndefined()
    await expect(disconnectAI()).rejects.toThrow('Wait')
    await apply()
  })
  expect(aiSession()).toEqual({...next, keepChat: false, hasKey: false})
})

test('invalid input, normalized settings and key rotation leave active chats alone', async () => {
  spyOn(project, 'remember').mockImplementation(() => {})
  const clear = reset()
  await configureAI(config, 'old-key')
  expect(canReuseAIKey(config.baseURL + '/chat/completions/')).toBeTrue()
  expect(canReuseAIKey(next.baseURL)).toBeFalse()
  expect(canReuseAIKey('')).toBeFalse()
  await expect(configureAI({...config, keepChat: false, model: ''}, '', clear)).rejects.toThrow('model ID')
  await configureAI({...config, baseURL: config.baseURL + '/'}, '', clear)
  await configureAI(config, 'new-key', clear)
  expect(clear).not.toHaveBeenCalled()
})

test('automatic summaries require opt-in and toggling them preserves the chat sessions', async () => {
  const save = spyOn(project, 'remember').mockImplementation(() => {})
  const clear = reset()
  await configureAI(config, 'fixture')
  expect(aiSession()?.autoSummaries).toBeUndefined()
  const enabled = {...config, autoSummaries: true}
  await configureAI(enabled, '', clear)
  expect(save.mock.calls.at(-1)).toEqual(['desk:ai', enabled])
  expect(savedAI().autoSummaries).toBeTrue()
  await configureAI({...config, autoSummaries: false}, '', clear)
  expect(save.mock.calls.at(-1)).toEqual(['desk:ai', config])
  expect(aiSession()).toEqual({...config, hasKey: true})
  expect(clear).not.toHaveBeenCalled()
})

test('changing models or tools in memory preserves the sessions and never writes a chat index', async () => {
  const memory = {...config, keepChat: false}
  const save = spyOn(project, 'remember').mockImplementation(() => {})
  const clear = reset()
  await configureAI(memory, '')
  for (const settings of [{...memory, model: 'other'}, {...memory, tools: false}, memory]) {
    await configureAI(settings, '', clear, false)
    expect(aiSession()).toMatchObject(settings)
  }
  expect(clear).not.toHaveBeenCalled()
  expect(save.mock.calls.every(([key]) => key === 'desk:ai')).toBeTrue()
})

test('a stale form cannot delete chats saved in another tab before the history lock is granted', async () => {
  const stored = spyOn(project, 'stored').mockReturnValue({...config, keepChat: false})
  const save = spyOn(project, 'remember').mockImplementation(() => {})
  const form = savedAI()
  const clear = reset()
  const descriptor = Object.getOwnPropertyDescriptor(navigator, 'locks')
  const request = mock(
    async (_: string, _options: LockOptions, callback: LockGrantedCallback<Promise<void>>) => {
      // The other tab has enabled history and released the lock since the form was opened.
      stored.mockReturnValue(config)
      await callback({name: 'test', mode: 'exclusive'})
    },
  )
  Object.defineProperty(navigator, 'locks', {configurable: true, value: {request}})
  try {
    await expect(configureAI(form, '', clear, form.keepChat)).rejects.toMatchObject({keepChat: true})
    await expect(disconnectAI(clear, form.keepChat)).rejects.toThrow('another window')
    expect(clear).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
    expect(aiSession()).toBeUndefined()
    // Only disabling the updated checkbox is an explicit decision to delete history.
    await configureAI(form, '', clear, true)
    expect(clear.mock.calls.map(([forget]) => forget)).toEqual([true])
    expect(request).toHaveBeenCalledTimes(3)
  } finally {
    if (descriptor) Object.defineProperty(navigator, 'locks', descriptor)
    else Reflect.deleteProperty(navigator, 'locks')
  }
})

test('a second browser window cannot mutate a busy history and disconnect releases ownership', async () => {
  const save = spyOn(project, 'remember').mockImplementation(() => {})
  const descriptor = Object.getOwnPropertyDescriptor(navigator, 'locks')
  let available = false
  let released = false
  const request = mock(
    async (_: string, options: LockOptions, callback: LockGrantedCallback<Promise<void>>) => {
      expect(options.ifAvailable).toBeTrue()
      await callback(available ? {name: 'test', mode: 'exclusive'} : null)
      released = true
    },
  )
  Object.defineProperty(navigator, 'locks', {configurable: true, value: {request}})
  try {
    await expect(configureAI(config, 'key')).rejects.toThrow('another window')
    expect(aiSession()).toBeUndefined()
    expect(save).not.toHaveBeenCalled()
    available = true
    await configureAI(config, 'key')
    await configureAI(next, 'different-key')
    expect(request).toHaveBeenCalledTimes(2)
    expect(released).toBeFalse()
    await disconnectAI()
    expect(released).toBeTrue()
  } finally {
    if (descriptor) Object.defineProperty(navigator, 'locks', descriptor)
    else Reflect.deleteProperty(navigator, 'locks')
  }
})
