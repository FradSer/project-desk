import {useRef, useState} from 'react'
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
import {useDesk} from './desk'
import {message} from './project'
import {Submit} from './ui'

type Close = {close: () => void}

export function AISettingsDialog({
  close,
  reset,
  setup,
  busy,
}: Close & {reset: ResetAI; setup: boolean; busy: boolean}) {
  const url = useRef<HTMLInputElement>(null)
  const [config, setConfig] = useState<AISettings>(savedAI)
  const [seenHistory, setSeenHistory] = useState(config.keepChat)
  const key = useRef<HTMLInputElement>(null)
  const current = aiSession()
  const reuse = canReuseAIKey(config.baseURL)
  const {handle, setNotice, setAIOpen, prompt} = useDesk()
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
      setAIOpen(false)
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
    if (setup) setAIOpen(true)
    else setNotice('AI settings saved')
  }
  return (
    <Submit
      title="AI settings"
      initialFocusRef={url}
      close={close}
      label={setup ? 'Continue' : 'Save'}
      submit={save}
      disabled={busy || !config.baseURL.trim() || !config.model.trim()}
    >
      <label>
        Base URL
        <input
          className="input"
          type="url"
          required
          ref={url}
          value={config.baseURL}
          onChange={(e) => setConfig({...config, baseURL: e.target.value})}
          spellCheck={false}
        />
        <span className="caption">
          Use an OpenAI-compatible Chat Completions endpoint, including its API version.
        </span>
      </label>
      <label>
        API key
        <input
          ref={key}
          className="input"
          type="password"
          autoComplete="off"
          placeholder={reuse ? 'Leave blank to keep the current key' : 'Optional for local models'}
        />
        <span className="caption">Your key stays in memory until you quit or disconnect.</span>
      </label>
      <label>
        Model
        <input
          className="input"
          required
          value={config.model}
          placeholder="Model ID"
          spellCheck={false}
          onChange={(e) => setConfig({...config, model: e.target.value})}
        />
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
              setAIOpen(true)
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
