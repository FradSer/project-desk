import type {Link, LinkReference, Parent, Root, Text} from 'mdast'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import {unified} from 'unified'
import type {Item} from './model'
import {distinct} from './project'

export const markdown = unified().use(remarkParse).use(remarkGfm)
const githubItem =
  /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/(issues|pull)\/([1-9]\d*)(?=[/?#]|$)/i
const reference = /(?:^|[^\w./#@-])((?:(?:[\w.-]+\/)?[\w.-]+)?#[1-9]\d*)(?![\w/#])/g

type Anchor = Link | LinkReference
type Span = {start: number; end: number; item: Item}

function decorate(anchor: Anchor, item: Item) {
  anchor.data = {...anchor.data, hProperties: {dataItemId: item.id}}
}

// A citation can cross emphasis boundaries. Split only the original text leaves,
// keeping the surrounding Markdown (including GFM tables and lists) intact.
function linkText(parent: Parent, node: Text, offset: number, spans: Span[]) {
  const parts: (Text | Link)[] = []
  let cursor = 0
  for (const {start, end, item} of spans) {
    const from = Math.max(0, start - offset)
    if (from > cursor) parts.push({type: 'text', value: node.value.slice(cursor, from)})
    cursor = end - offset
    const label = node.value.slice(from, cursor)
    const link: Link = {
      type: 'link',
      url: item.url ?? '#' + item.number,
      children: [{type: 'text', value: label}],
    }
    decorate(link, item)
    parts.push(link)
  }
  if (cursor < node.value.length) parts.push({type: 'text', value: node.value.slice(cursor)})
  parent.children.splice(parent.children.indexOf(node), 1, ...parts)
}

export function itemReferences(items: Item[], repository?: string) {
  const index = new Map<string, Item | undefined>()
  for (const item of distinct(items)) {
    if (item.archived || !item.number || (item.kind !== 'Issue' && item.kind !== 'PullRequest')) continue
    const keys: string[] = []
    if (!repository || repository.toLowerCase() === item.repo?.nameWithOwner.toLowerCase())
      keys.push('#' + item.number)
    if (item.repo) {
      const repo = item.repo.nameWithOwner.toLowerCase()
      keys.push(repo + '#' + item.number, repo.split('/').pop() + '#' + item.number)
    }
    // A shared number is usable only when the reference identifies exactly one item.
    for (const key of keys) index.set(key, index.has(key) ? undefined : item)
  }

  function scan(root: Root, mode: 'mentions' | 'sources' | 'inline') {
    if (!index.size) return []
    let text = ''
    const definitions = new Map<string, string>()
    const links = new Map<Anchor, number>()
    const labels = new Map<number, Anchor>()
    const leaves: {node: Text; parent: Parent; offset: number}[] = []
    function read(parent: Parent, anchor?: Anchor) {
      for (const node of parent.children) {
        if (node.type === 'text') {
          if (anchor) {
            for (const hash of node.value.matchAll(/#/g)) labels.set(text.length + hash.index, anchor)
          } else if (mode === 'inline') leaves.push({node, parent, offset: text.length})
          text += node.value
        } else if (node.type === 'link' || node.type === 'linkReference') {
          links.set(node, text.length)
          read(node, node)
        } else if ('children' in node) {
          read(node, anchor)
          if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'tableCell') text += '\n'
        } else {
          if (node.type === 'definition' && !definitions.has(node.identifier))
            definitions.set(node.identifier, node.url)
          text += ' '
        }
      }
    }
    read(root)
    const spans: Span[] = []
    const visible = text.replace(/\b(?:\w+:\/\/|www\.)[^\s，。；、]+/gi, (url) => ' '.repeat(url.length))
    const target = (link: Anchor) =>
      (link.type === 'link' ? link.url : definitions.get(link.identifier))?.match(githubItem)
    function linkedItem([, repo, path, number]: RegExpMatchArray, ref?: string) {
      const key = repo.toLowerCase() + '#' + number
      if (ref && ref !== '#' + number && ref !== key && ref !== key.split('/')[1]) return
      const item = index.get(key)
      if (item?.kind === (path.toLowerCase() === 'pull' ? 'PullRequest' : 'Issue')) return item
    }
    for (const match of visible.matchAll(reference)) {
      const ref = match[1].toLowerCase()
      const link = labels.get(match.index + match[0].indexOf('#'))
      const url = link && target(link)
      const item = url ? linkedItem(url, ref) : index.get(ref)
      if (!item) {
        if (link) links.delete(link)
        continue
      }
      if (!link || mode === 'mentions') {
        const end = match.index + match[0].length
        spans.push({start: end - ref.length, end, item})
      }
    }
    // Only plain citations become item previews. Explicit GitHub links keep
    // their own destinations, even when their labels match a project item.
    if (mode === 'mentions') return distinct(spans.map((s) => s.item))
    if (mode === 'sources') {
      for (const [link, start] of links) {
        const url = target(link)
        if (!url || !/^https:/i.test(url[0])) continue
        const item = linkedItem(url)
        if (item) spans.push({start, end: start, item})
      }
      return distinct(spans.sort((a, b) => a.start - b.start).map((s) => s.item))
    }
    let start = 0
    for (const {node, parent, offset} of leaves) {
      while (spans[start]?.end <= offset) start++
      let end = start
      while (spans[end]?.start < offset + node.value.length) end++
      if (end > start) linkText(parent, node, offset, spans.slice(start, end))
    }
    return []
  }

  return {
    mentioned: (answer: string) => (answer.includes('#') ? scan(markdown.parse(answer), 'mentions') : []),
    sources: (answer: string) => (answer ? scan(markdown.parse(answer), 'sources') : []),
    plugin: () => (tree: Root) => {
      scan(tree, 'inline')
    },
  }
}

export function mentionedItems(answer: string, items: Item[]): Item[] {
  return itemReferences(items).mentioned(answer)
}
