import {isMyGo} from 'mygo-runtime'
import {fetch as desktopFetch} from '@mygo-plugins/fetch'
import {Desktop} from './mygo'
import {remember, stored} from './project'

export type AISettings = {baseURL: string; model: string; keepChat: boolean; tools: boolean}
const settingsKey = 'desk:ai'
const defaults: AISettings = {baseURL: 'https://api.openai.com/v1', model: '', keepChat: false, tools: true}
let session: (AISettings & {hasKey: boolean}) | undefined
let browserKey = ''

export const aiSession = () => session
export const savedAI = () => session ?? stored(settingsKey, defaults)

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

export async function configureAI(input: AISettings, key: string) {
  const baseURL = aiBaseURL(input.baseURL)
  const model = input.model.trim()
  if (!model || /[\r\n]/.test(model)) throw Error('Enter a model ID.')
  key = key.trim()
  if (key.length > 4096 || /[^!-~]/.test(key)) throw Error('Invalid API key format.')
  const keepKey = !!session?.hasKey && session.baseURL === baseURL && !key
  if (!keepKey) {
    if (isMyGo()) await Desktop.configureAI(baseURL, key)
    else browserKey = key
  }
  const settings = {baseURL, model, keepChat: input.keepChat, tools: input.tools}
  session = {...settings, hasKey: keepKey || !!key}
  remember(settingsKey, settings)
}

export async function disconnectAI() {
  if (isMyGo()) await Desktop.configureAI('', '')
  session = undefined
  browserKey = ''
  remember(settingsKey, undefined)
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
