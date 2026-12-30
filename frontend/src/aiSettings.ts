import {isMyGo} from 'mygo-runtime'
import {fetch as desktopFetch} from '@mygo-plugins/fetch'
import {Desktop} from './mygo'
import {remember, stored} from './project'

export type AISettings = {baseURL: string; model: string; keepChat: boolean; tools: boolean}
export type ResetAI = (forget: boolean, apply: () => Promise<void>) => Promise<void>
const settingsKey = 'desk:ai'
const defaults: AISettings = {baseURL: 'https://api.openai.com/v1', model: '', keepChat: false, tools: true}
let session: (AISettings & {hasKey: boolean}) | undefined
let browserKey = ''
let changing = false
let releaseHistory: (() => void) | undefined

// Each saved chat has one Pi writer. The list and the delete-all action are shared across
// projects, so tabs must agree on one owner for the lifetime of a history-enabled session.
function reserveHistory(locks: LockManager) {
  return new Promise<() => void>((ready, reject) => {
    locks
      .request('desk:ai:chats', {ifAvailable: true}, (lock) => {
        if (!lock) throw Error('Saved chats are open in another window. Close that window and try again.')
        return new Promise<void>((release) => ready(release))
      })
      .catch(reject)
  })
}

export const aiSession = () => session
export const savedAI = () => session ?? stored(settingsKey, defaults)

export class AIHistoryChanged extends Error {
  constructor(readonly keepChat: boolean) {
    super(
      'Chat history settings changed in another window. Review the updated history option before continuing.',
    )
  }
}

export function aiBaseURL(input: string) {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    throw Error('Enter the full base URL, including https:// or http://.')
  }
  if (url.username || url.password || /[?#\\]/.test(input))
    throw Error('Remove credentials, query parameters and fragments from the base URL.')
  const local = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local))
    throw Error('Use HTTPS or a local HTTP server.')
  return url.href.replace(/\/+$/, '').replace(/\/chat\/completions$/, '')
}

export function canReuseAIKey(input: string) {
  try {
    return !!session?.hasKey && session.baseURL === aiBaseURL(input)
  } catch {
    return false
  }
}

export async function configureAI(input: AISettings, key: string, reset?: ResetAI, seenHistory?: boolean) {
  const baseURL = aiBaseURL(input.baseURL)
  const model = input.model.trim()
  if (!model || /[\r\n]/.test(model)) throw Error('Enter a model ID.')
  key = key.trim()
  if (key.length > 4096 || /[^!-~]/.test(key)) throw Error('Invalid API key format.')
  const settings = {baseURL, model, keepChat: input.keepChat, tools: input.tools}
  await changeAI(settings, key, reset, seenHistory)
}

export function disconnectAI(reset?: ResetAI, seenHistory?: boolean) {
  return changeAI(undefined, '', reset, seenHistory)
}

async function changeAI(
  settings: AISettings | undefined,
  key: string,
  reset?: ResetAI,
  seenHistory?: boolean,
) {
  if (changing) throw Error('Wait for the current AI settings change to finish.')
  const keepKey = !!session?.hasKey && session.baseURL === settings?.baseURL && !key

  // Publish the replacement session only after cleanup, storage and the bridge succeed.
  let applied = false
  async function apply() {
    if (!keepKey) {
      if (isMyGo()) await Desktop.configureAI(settings?.baseURL ?? '', key)
      else browserKey = key
    }
    session = settings && {...settings, hasKey: keepKey || !!key}
    applied = true
  }
  changing = true
  try {
    const locks = globalThis.navigator?.locks
    if (locks && !releaseHistory) releaseHistory = await reserveHistory(locks)
    // A different window can enable history after this form opens, even while we wait for the lock.
    const previous = stored<AISettings | undefined>(settingsKey, undefined)
    const savedHistory = !!previous?.keepChat
    if (seenHistory !== undefined && seenHistory !== savedHistory) throw new AIHistoryChanged(savedHistory)
    const forget = (savedHistory || !!session?.keepChat) && !settings?.keepChat
    const changed =
      forget ||
      !session ||
      !settings ||
      session.baseURL !== settings.baseURL ||
      session.model !== settings.model ||
      session.tools !== settings.tools ||
      session.keepChat !== settings.keepChat
    // Existing in-memory sessions already enforce their own scope and resume when settings match.
    const preserveMemory = session?.keepChat === false && settings?.keepChat === false && !forget
    // Detect unavailable settings storage before deleting any saved data.
    if (changed) remember(settingsKey, settings)
    try {
      if (changed && reset && !preserveMemory) await reset(forget, apply)
      else await apply()
    } catch (error) {
      if (changed && !applied) remember(settingsKey, previous)
      throw error
    }
  } finally {
    if (!session?.keepChat) {
      releaseHistory?.()
      releaseHistory = undefined
    }
    changing = false
  }
}

// Pi supplies the request body and cancellation signal. Keep authentication out of
// both Pi's transcript and the SDK's headers. The native bridge adds its own key.
export async function chatRequest(baseURL: string, init: RequestInit) {
  if (!session || baseURL !== session.baseURL) throw Error('Check AI settings before sending.')
  const headers = new Headers({'Content-Type': 'application/json', Accept: 'text/event-stream'})
  const native = isMyGo()
  if (!native && browserKey) headers.set('Authorization', 'Bearer ' + browserKey)
  const send = native ? desktopFetch : fetch
  return send(baseURL + '/chat/completions', {
    method: 'POST',
    headers,
    body: init.body,
    signal: init.signal,
    credentials: 'omit',
    redirect: 'error',
  })
}
