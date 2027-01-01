import {useEffect, useMemo, useReducer, useState} from 'react'
import {IconButton, Spinner} from '@primer/react'
import {
  ChevronDownIcon,
  ChevronUpIcon,
  GearIcon,
  SparklesFillIcon,
  SquareFillIcon,
  SyncIcon,
} from '@primer/octicons-react'
import type {Nodes} from 'mdast'
import type {Item} from './model'
import {summaryDescription, summaryLimit} from './aiContext'
import {aiSession} from './aiSettings'
import {listedModel} from './aiProviders'
import {markdown, type itemReferences} from './aiReferences'
import {useDesk} from './desk'
import {message} from './project'
import {Markdown} from './Markdown'

const sentences = new Intl.Segmenter(undefined, {granularity: 'sentence'})

// Quote the first two distinct sentences that add something beyond the title.
export function descriptionExtract(title: string, body: string) {
  const normalize = (s: string) =>
    s
      .trim()
      .replace(/[.!?。！？]+$/, '')
      .toLowerCase()
  const subject = normalize(title)
  const seen = new Set([subject])
  const lines: string[] = []
  let fallback = ''
  function read(node: Nodes): string {
    if (lines.length === 2) return ''
    if (node.type === 'text' || node.type === 'inlineCode') return node.value
    if (node.type === 'break') return ' '
    if (node.type === 'delete' || !('children' in node)) return ''
    const text = node.children.map(read).join('')
    if (node.type === 'heading' && !fallback) fallback = text.trim()
    if (node.type === 'paragraph' || node.type === 'tableCell') {
      for (const {segment} of sentences.segment(text.replace(/\s+/g, ' '))) {
        const key = normalize(segment)
        if (key === subject) fallback = title
        if (!key || seen.has(key)) continue
        seen.add(key)
        lines.push(segment.trim())
        if (lines.length === 2) break
      }
    }
    return text
  }
  read(markdown.parse(summaryDescription(body)))
  const extract = lines.join(' ') || fallback || title
  return extract.length > 280
    ? extract
        .slice(0, 279)
        .replace(/[\uD800-\uDBFF]$/, '')
        .trimEnd() + '…'
    : extract
}

type Summary = Pick<Item, 'title' | 'body'> & {text?: string; error?: string; request?: AbortController}

// The project window owns the cache, including when a panel is covered or reopened.
export function useSummaries() {
  const settings = aiSession()
  const cache = useMemo(
    () => new Map<string, Summary>(),
    [settings?.provider, settings?.baseURL, settings?.model],
  )
  const [revision, refresh] = useReducer((n) => n + 1, 0)
  useEffect(
    () => () => {
      for (const entry of cache.values()) entry.request?.abort()
      cache.clear()
    },
    [cache],
  )

  function get({id, title, body}: Item) {
    const entry = cache.get(id)
    return entry?.title === title && entry.body === body ? entry : undefined
  }
  async function generate(item: Item) {
    const old = get(item)
    if (
      !settings ||
      settings !== aiSession() ||
      old?.request ||
      !item.body.trim() ||
      item.kind === 'Redacted'
    )
      return
    const {id, title, body} = item
    cache.get(id)?.request?.abort()
    const request = new AbortController()
    const entry: Summary = {title, body, request, text: old?.text}
    cache.set(id, entry)
    refresh()
    try {
      const {summarizeDescription} = await import('./aiChat')
      entry.text = await summarizeDescription(settings, title, body, request.signal)
    } catch (error) {
      if (!request.signal.aborted) entry.error = message(error)
    } finally {
      entry.request = undefined
      if (cache.get(id) === entry) refresh()
    }
  }
  // Keep memoized item panels stable during unrelated streaming chat updates.
  return useMemo(() => ({settings, get, generate}), [settings, cache, revision])
}

export type SummaryStore = ReturnType<typeof useSummaries>

export function ItemSummary({
  item,
  active,
  store,
  references,
}: {
  item: Item
  active: boolean
  store: SummaryStore
  references: ReturnType<typeof itemReferences>
}) {
  const {setModal} = useDesk()
  const [collapsed, setCollapsed] = useState(false)
  const {settings, get, generate} = store
  const entry = get(item)
  const model = settings && (listedModel(settings)?.name ?? settings.model)
  const extract = useMemo(() => descriptionExtract(item.title, item.body), [item.title, item.body])
  useEffect(() => {
    if (active && !entry && settings?.autoSummaries) void generate(item)
  }, [active, entry, settings, item, generate])
  const run = () => {
    setCollapsed(false)
    void generate(item)
  }
  return (
    <section className="detail-summary" aria-label="AI summary">
      <div className="pp-row">
        <SparklesFillIcon />
        <strong>AI summary</strong>
        <span className="grow caption truncate">{entry?.text ? model : 'Local extract'}</span>
        {entry?.request ? (
          <>
            <Spinner size="small" />
            <IconButton
              variant="invisible"
              size="small"
              icon={SquareFillIcon}
              aria-label="Stop summary"
              onClick={() => entry.request?.abort()}
            />
          </>
        ) : !settings ? (
          <IconButton
            variant="invisible"
            size="small"
            icon={GearIcon}
            aria-label="Set up AI summaries"
            onClick={() => setModal({type: 'aiSettings'})}
          />
        ) : (
          <IconButton
            variant="invisible"
            size="small"
            icon={SyncIcon}
            aria-label={entry?.text ? 'Regenerate summary' : entry?.error ? 'Retry' : 'Summarize'}
            description={'Summarize the saved title and description with ' + new URL(settings.baseURL).host}
            onClick={run}
          />
        )}
        <IconButton
          icon={collapsed ? ChevronDownIcon : ChevronUpIcon}
          size="small"
          variant="invisible"
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expand summary' : 'Collapse summary'}
          onClick={() => setCollapsed(!collapsed)}
        />
      </div>
      {!collapsed && (
        <div className="summary-body" aria-live="polite" aria-busy={!!entry?.request}>
          {entry?.text ? <Markdown references={references}>{entry.text}</Markdown> : extract}
          {item.body.length > summaryLimit && (
            <div className="caption">
              Based on the first {summaryLimit.toLocaleString('en-US')} characters.
            </div>
          )}
          {entry?.error && (
            <div className="caption" role="alert">
              {entry.error}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
