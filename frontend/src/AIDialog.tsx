import {useRef, useState} from 'react'
import {SegmentedControl, Select} from '@primer/react'
import {
  AIHistoryChanged,
  aiSession,
  canReuseAIKey,
  configureAI,
  disconnectAI,
  savedAI,
  type AISettings,
  type ResetAI,
} from './aiSettings'
import type {planChanges} from './aiActions'
import {listedModel, preset, providers, type AIProvider} from './aiProviders'
import {useDesk} from './desk'
import {message} from './project'
import {Submit} from './ui'

type Close = {close: () => void}
const providerList = Object.keys(providers) as AIProvider[]

export function AISettingsDialog({
  close,
  reset,
  setup,
  busy,
}: Close & {reset: ResetAI; setup?: {quote?: string}; busy: boolean}) {
  const url = useRef<HTMLInputElement>(null)
  const [config, setConfig] = useState<AISettings>(savedAI)
  const [seenHistory, setSeenHistory] = useState(config.keepChat)
  const key = useRef<HTMLInputElement>(null)
  const [enteredKey, setEnteredKey] = useState(false)
  const current = aiSession()
  const provider = config.provider ?? 'custom'
  const {name, models} = providers[provider]
  const custom = provider === 'custom'
  const reuse = canReuseAIKey(config.baseURL, provider)
  const [manual, setManual] = useState(() => !listedModel(config))
  const drafts = useRef<Partial<Record<AIProvider, {baseURL: string; model: string}>>>({})
  function selectProvider(next: AIProvider) {
    if (provider === next) return
    setEnteredKey(false)
    drafts.current[provider] = {baseURL: config.baseURL, model: config.model}
    const choice = {...preset(next), ...drafts.current[next]}
    setManual(!listedModel(choice))
    setConfig({...config, ...choice, autoSummaries: false})
  }
  const {handle, setNotice, closeChats, openChat, panels, prompt} = useDesk()
  const itemId = panels.at(-1)?.itemId
  function checkHistory(error: unknown): never {
    if (error instanceof AIHistoryChanged) {
      setSeenHistory(error.keepChat)
      setConfig((old) => ({...old, keepChat: error.keepChat}))
    }
    throw error
  }
  function disconnect() {
    const clear = async () => {
      await disconnectAI(reset, seenHistory).catch(checkHistory)
      closeChats()
      setNotice('AI disconnected')
    }
    if (seenHistory) {
      prompt({
        title: 'Disconnect AI?',
        label: 'Disconnect and delete chats',
        text: 'This removes the API key, AI settings and saved chats for all projects on this device.',
        danger: true,
        accept: clear,
      })
    } else {
      void handle(async () => {
        await clear()
        close()
      })
    }
  }
  async function save() {
    await configureAI(config, key.current?.value || '', reset, seenHistory).catch(checkHistory)
    if (setup) openChat(itemId, setup)
    else setNotice('AI settings saved')
  }
  return (
    <Submit
      title="AI settings"
      initialFocusRef={custom ? url : key}
      close={close}
      label={setup ? 'Continue' : 'Save'}
      submit={save}
      disabled={busy || !config.baseURL.trim() || !config.model.trim() || (!custom && !reuse && !enteredKey)}
    >
      <div className="pp-section">
        <strong>Provider</strong>
        <SegmentedControl aria-label="Provider" fullWidth onChange={(i) => selectProvider(providerList[i])}>
          {providerList.map((id) => (
            <SegmentedControl.Button key={id} selected={id === provider}>
              {providers[id].name}
            </SegmentedControl.Button>
          ))}
        </SegmentedControl>
      </div>
      {custom ? (
        <label>
          Base URL
          <input
            className="input"
            type="url"
            required
            ref={url}
            placeholder="http://127.0.0.1:11434/v1"
            value={config.baseURL}
            onChange={(e) => setConfig({...config, baseURL: e.target.value, autoSummaries: false})}
            spellCheck={false}
          />
          <span className="caption">Use an OpenAI-compatible Chat Completions base URL.</span>
        </label>
      ) : (
        <label>
          Model
          <Select
            block
            aria-label="Model"
            value={manual ? '' : config.model}
            onChange={(e) => {
              setManual(!e.target.value)
              setConfig({...config, model: e.target.value, autoSummaries: false})
            }}
          >
            {models.map(({id, name}) => (
              <Select.Option value={id} key={id}>
                {name}
              </Select.Option>
            ))}
            <Select.Option value="">Other model ID…</Select.Option>
          </Select>
        </label>
      )}
      {manual && (
        <label>
          Model ID
          <input
            className="input"
            required
            value={config.model}
            placeholder="Model ID"
            spellCheck={false}
            onChange={(e) => setConfig({...config, model: e.target.value, autoSummaries: false})}
          />
        </label>
      )}
      <label>
        API key
        <input
          key={provider}
          ref={key}
          className="input"
          type="password"
          required={!custom && !reuse}
          onChange={(e) => setEnteredKey(!!e.target.value.trim())}
          autoComplete="off"
          placeholder={
            reuse
              ? 'Leave blank to keep the current key'
              : custom
                ? 'Optional for local models'
                : name + ' API key'
          }
        />
        <span className="caption">
          {custom
            ? 'Your key stays in memory until you quit or disconnect.'
            : 'Kept in memory and sent only to ' + new URL(config.baseURL).host + '.'}
        </span>
      </label>
      <div className="pp-section">
        <label className="pp-row">
          <input
            type="checkbox"
            checked={config.tools}
            onChange={(e) => setConfig({...config, tools: e.target.checked})}
          />
          Enable project tools for models that support function calling
        </label>
        {config.tools && (
          <span className="caption">
            Project chats can search across views and send matching data to your model. Select rows or open an
            item to limit the scope. Changes require review.
          </span>
        )}
        <label className="pp-row">
          <input
            type="checkbox"
            checked={!!config.autoSummaries}
            onChange={(e) => setConfig({...config, autoSummaries: e.target.checked})}
          />
          Automatically send the saved title and description to this model for a summary when I open an item
        </label>
        <label className="pp-row">
          <input
            type="checkbox"
            checked={config.keepChat}
            onChange={(e) => setConfig({...config, keepChat: e.target.checked})}
          />
          Save chats and their project data on this device
        </label>
        {seenHistory && !config.keepChat && (
          <span className="caption">Saving will delete saved chats for all projects on this device.</span>
        )}
        {busy && <span className="caption">Wait for active replies to finish before changing settings.</span>}
        {setup && !current && (
          <button
            type="button"
            className="textLink"
            onClick={() => {
              close()
              openChat(itemId, setup)
            }}
          >
            Use local skills without a model
          </button>
        )}
        {current && (
          <button type="button" className="textLink" disabled={busy} onClick={disconnect}>
            Disconnect AI
          </button>
        )}
      </div>
    </Submit>
  )
}

export function AIReviewDialog({
  close,
  plan,
  stale,
  done,
}: Close & {
  plan: ReturnType<typeof planChanges>
  stale: boolean
  done: (error?: string) => void
}) {
  const {p, live, writing, commit, setNotice} = useDesk()
  const n = plan.summary.length
  async function apply() {
    try {
      await commit(plan.edit, {refreshFirst: true, forceRefresh: true})
      setNotice(`${n} ${n === 1 ? 'change' : 'changes'} applied ${live ? 'on GitHub' : 'locally'}`)
      done()
    } catch (e) {
      done(message(e))
    }
  }
  return (
    <Submit
      title="Review project changes"
      label={live ? 'Apply to GitHub' : 'Apply locally'}
      wide
      initialFocusRef="cancel"
      disabled={stale || !p.canUpdate || writing}
      close={close}
      submit={apply}
    >
      <p className="promptCopy">
        {stale
          ? 'The shared project data changed. Close this review and ask again with the current items.'
          : live
            ? 'This will update ' + p.owner + '/' + p.title + ' on GitHub.'
            : 'These changes apply only to the local sample.'}
      </p>
      {plan.summary.map(({detail}, index) => (
        <div className="pp-section promptCopy" key={index}>
          {detail}
        </div>
      ))}
    </Submit>
  )
}
