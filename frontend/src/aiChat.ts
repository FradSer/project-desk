import './aiRuntime'
import {BACKGROUND_CONTEXT as ctx} from '@earendil-works/chord/context'
import type {Api, Model} from '@earendil-works/pi-ai'
import {anthropicMessagesApi} from '@earendil-works/pi-ai/api/anthropic-messages.lazy'
import {openAICompletionsApi} from '@earendil-works/pi-ai/api/openai-completions.lazy'
import {openAIResponsesApi} from '@earendil-works/pi-ai/api/openai-responses.lazy'
import {createModels, createProvider} from '@earendil-works/pi-ai/models'
import {ANTHROPIC_MODELS} from '@earendil-works/pi-ai/providers/anthropic.models'
import {OPENAI_MODELS} from '@earendil-works/pi-ai/providers/openai.models'
import {
  createRegistry,
  defineExtension,
  defineTool,
  GenerationTask,
  Harness,
  hook,
  MemoryStorage,
  type LiveState,
} from '@earendil-works/pi-durable'
import {arr, int, obj, str} from '@earendil-works/pi-schema'
import {IndexedDbStorage} from '@earendil-works/pi-durable/storage/indexeddb'
import instructions from '../../skills/github-projects/SKILL.md?raw'
import type {ProjectChanges} from './aiActions'
import {chatRequest, type AISettings} from './aiSettings'
import {ghpmCommand} from './ghpm'
import {ghpmInstructions} from './ghpmInstructions'

const proposed = 'Submitted one batch for review. Only the user can apply it.'
const proposalLine = {role: 'proposal', text: 'Proposed project changes.'} as const
// Tool calls can only stage typed data. Only the review dialog can run a project edit.
function projectTools(stage: (changes: ProjectChanges) => void) {
  let multiple = false
  const change = defineTool({
    name: 'propose_project_changes',
    description:
      'Propose one batch of updates and new project drafts for review. Use [] for unused lists. Never writes directly.',
    replay: 'unsafe',
    parameters: obj({
      updates: arr(
        obj({
          row: int({
            minimum: 1,
            description: 'Internal row of the record matched by tableRows or issue number.',
          }),
          field: str({minLength: 1, description: 'Exact editableFields name.'}),
          value: str({minLength: 1, description: 'Exact option name, YYYY-MM-DD or number as text.'}),
        }),
        {maxItems: 20},
      ),
      drafts: arr(obj({title: str({minLength: 1, maxLength: 256}), body: str({maxLength: 4000})}), {
        maxItems: 20,
      }),
    }),
    execute: async (changes) => {
      if (multiple) throw Error('Submit a single batch. No changes were staged.')
      stage(changes)
      return {output: [{type: 'text', text: proposed}], control: {terminate: true}}
    },
  })
  return defineExtension({
    name: 'github-projects',
    tools: [change],
    hooks: [
      hook(GenerationTask, {
        afterResponse(message) {
          multiple = message.content.filter((part) => part.type === 'toolCall').length > 1
        },
      }),
    ],
  })
}

export type ChatLine = {role: 'user' | 'assistant' | 'proposal'; text: string}
export type AIChat = {
  history: ChatLine[]
  readOnly: boolean
  ask: (
    question: string,
    partial: (text: string) => void,
    signal: AbortSignal,
    validate?: (changes: ProjectChanges) => void,
  ) => Promise<ProjectChanges | undefined>
  close: () => Promise<void>
}

function textOf(content: readonly {type: string; text?: string}[]) {
  return content
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('')
    .trim()
}

function requestError(status: number) {
  if (status === 401 || status === 403) return 'Access denied. Check your API key and model permissions.'
  if (status === 429) return 'The model is rate limited. Try again later.'
  if (status >= 500) return `Model service unavailable (HTTP ${status}). Try again later.`
  if (!status) return 'Could not reach the model. Check the base URL and your connection.'
  if (status !== 200) return `Model request failed (HTTP ${status}). Check the base URL and model ID.`
  return 'No complete answer received. Check that the model supports the selected streaming API.'
}

const adapters = {openai: openAIResponsesApi, anthropic: anthropicMessagesApi, custom: openAICompletionsApi}

function chatModel({provider, baseURL, model}: AISettings): Model<Api> {
  const fallback = {
    id: model,
    name: model,
    baseUrl: baseURL,
    reasoning: false,
    input: ['text' as const],
    contextWindow: 32768,
    maxTokens: 4096,
    cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0},
  }
  // Replay only the current instructions and tools when switching between chat and ghpm commands.
  if (provider === 'openai') {
    const preset = Object.values(OPENAI_MODELS).find((m) => m.id === model)
    return {
      ...(preset ?? fallback),
      provider,
      api: 'openai-responses',
      compat: {...preset?.compat, supportsMidConvoSystemMessages: false, supportsToolSearch: false},
    }
  }
  if (provider === 'anthropic') {
    const preset = Object.values(ANTHROPIC_MODELS).find((m) => m.id === model)
    return {
      ...(preset ?? fallback),
      provider,
      api: 'anthropic-messages',
      // Use only the selected model and the standard Messages API.
      compat: {
        ...preset?.compat,
        allowedFallbackModels: [],
        supportsMidConvoSystemMessages: false,
        supportsMidConvoEffort: false,
      },
    }
  }
  return {
    ...fallback,
    provider: 'project-desk',
    api: 'openai-completions',
    compat: {supportsUsageInStreaming: false, supportsStore: false},
  }
}

export async function openChat(
  settings: AISettings,
  snapshot: string,
  database: string,
  canManage = false,
  selection = '',
): Promise<AIChat> {
  const {baseURL, model, keepChat} = settings
  const profile = chatModel(settings)
  const provider = profile.provider
  const api = adapters[settings.provider ?? 'custom']()
  const models = createModels()
  let status = 0
  // The SDK requires a non-empty credential even for a keyless local server.
  // chatRequest discards its headers and uses only the configured session.
  const send = (async (_: RequestInfo | URL, init: RequestInit = {}) => {
    const response = await chatRequest(baseURL, init, settings.provider)
    status = response.status
    if (response.ok) return response
    // A provider error body may echo credentials. Do not put it in the transcript.
    await response.body?.cancel()
    return new Response(null, {status})
  }) as typeof fetch
  models.setProvider(
    createProvider({
      id: provider,
      // Pi interprets OpenAI keys without the sk- prefix as a ChatGPT sign-in.
      auth: {apiKey: {name: provider, resolve: async () => ({auth: {apiKey: 'sk-placeholder'}})}},
      models: [profile],
      api: {
        stream: (m, input, options) => api.stream(m, input, {...options, fetch: send}),
        streamSimple: (m, input, options) => api.streamSimple(m, input, {...options, fetch: send}),
      },
    }),
  )

  const registry = createRegistry()
  let stage: ((changes: ProjectChanges) => void) | undefined
  if (canManage)
    registry.install(
      projectTools((changes) => {
        if (!stage) throw Error('There is no active request for this change.')
        stage(changes)
      }),
    )
  const storage = keepChat ? await IndexedDbStorage.open(database) : new MemoryStorage()
  const harness = await Harness.open(
    storage,
    {
      models,
      registry,
      settings: {
        retry: {enabled: false},
        compaction: {enabled: false},
        stream: {maxRetries: 0, timeoutMs: 120_000, cacheRetention: 'none'},
      },
    },
    ctx,
  )
  try {
    const root = await harness.root(ctx)
    const {entries} = await root.context(ctx)
    // Scope metadata stays in Pi's local entry, outside the provider messages.
    const identity = [baseURL, model, canManage, selection]
    if (provider !== 'project-desk') identity.push(provider)
    const scope = JSON.stringify(identity)
    // Opening a saved conversation must never restart an interrupted request.
    let readOnly = keepChat && (await harness.inspect(ctx)).submissions.length > 0
    const history: ChatLine[] = []
    for (const entry of entries) {
      const message = entry.model?.[0]
      if (message?.role === 'user') {
        const content = message.content
        if (
          !history.length &&
          (entry.data !== scope ||
            typeof content === 'string' ||
            content[0]?.type !== 'text' ||
            content[0].text !== snapshot)
        )
          readOnly = true
        const text = typeof content === 'string' ? content : textOf(content.slice(-1))
        if (entry.kind !== 'desk.retry') history.push({role: 'user', text})
      }
      if (message?.role === 'assistant' && message.stopReason === 'stop') {
        const text = textOf(message.content)
        if (text) history.push({role: 'assistant', text})
      }
      if (message?.role === 'toolResult' && !message.isError && textOf(message.content) === proposed)
        history.push(proposalLine)
    }

    const ask: AIChat['ask'] = async (question, partial, signal, validate) => {
      if (readOnly) throw Error('Start a new chat to use the current project data and AI settings.')
      const command = ghpmCommand(question)
      const guide = command ? '\n' + ghpmInstructions(command) : ''
      // Keep relative dates current without invalidating yesterday's saved conversation.
      const now = new Date()
      const day = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
      await root.configure(
        {
          instructions: `${instructions}${guide}\nToday is ${day} in the user's time zone.`,
          tools: command ? [] : null,
          model: {provider, modelId: model},
          maxTurns: 1,
        },
        ctx,
      )
      status = 0
      let proposal: ProjectChanges | undefined
      let rejection: unknown
      stage = (changes) => {
        try {
          validate?.(changes)
          proposal = changes
        } catch (error) {
          // Keep local validation details out of the provider's tool transcript.
          rejection = error
          throw Error('Project Desk rejected the batch. No changes were staged.')
        }
      }
      const watch = await root.watch(ctx)
      watch.start(async (call) => {
        if (call.kind !== 'value') return
        const state = call.value.docs['pi.live'] as LiveState | undefined
        const content = state?.generation?.message?.content
        if (content) partial(textOf(content))
      })
      const stop = () => {
        void root.abort(ctx).catch(() => {})
      }
      try {
        signal.throwIfAborted()
        const retry = history.at(-1)?.role === 'user' && history.at(-1)?.text === question
        const submission = await root.submit(
          retry
            ? {type: 'continue'}
            : {
                type: 'input',
                content: history.length
                  ? question
                  : [
                      {type: 'text', text: snapshot},
                      {type: 'text', text: question},
                    ],
                entry: {kind: 'desk.question', data: history.length ? null : scope},
              },
          ctx,
        )
        if (!retry) history.push({role: 'user', text: question})
        signal.addEventListener('abort', stop, {once: true})
        if (signal.aborted) stop()
        const done = await submission.wait(ctx)
        signal.throwIfAborted()
        if (rejection) throw rejection
        if (done.status === 'unanswered' && done.reason === 'turn_limit')
          throw Error('The model proposed an invalid change. Ask for one batch using the available fields.')
        if (done.status !== 'done' || done.type === 'write') throw Error(requestError(status))
        if (proposal) {
          history.push({role: 'proposal', text: 'Prepared changes for review.'})
          return proposal
        }
        const entry = (await root.context(ctx)).entries.find((e) => e.id === done.answer)
        const answer = entry?.model?.[0]
        if (answer?.role !== 'assistant') throw Error(requestError(status))
        const text = textOf(answer.content)
        if (answer.stopReason === 'length' || !text) {
          // Pi considers these answers final. Omit them durably so a retry continues the original input.
          const edit = await root.submit(
            {type: 'write', entry: {kind: 'desk.incomplete', edits: [{action: 'omit', target: done.answer}]}},
            ctx,
          )
          await edit.wait(ctx)
          if (answer.stopReason === 'length')
            throw Error('The answer was cut off. Try a more specific question.')
          throw Error(requestError(status))
        }
        history.push({role: 'assistant', text})
        return undefined
      } finally {
        signal.removeEventListener('abort', stop)
        await watch.stop()
      }
    }
    let pending: ReturnType<AIChat['ask']> | undefined
    return {
      history,
      readOnly,
      ask(...args) {
        if (pending) return Promise.reject(Error('Wait for the current answer to finish.'))
        pending = ask(...args).finally(() => {
          stage = undefined
          pending = undefined
        })
        return pending
      },
      async close() {
        // Pi must commit cancellation before closing a saved session during project switches.
        await pending?.catch(() => {})
        await harness.close(ctx)
      },
    }
  } catch (e) {
    await harness.close(ctx)
    throw e
  }
}
