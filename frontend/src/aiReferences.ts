import {fromMarkdown} from 'mdast-util-from-markdown'
import type {Item} from './model'
import {distinct} from './project'

// Read link labels and emphasis as prose. Code, images and link destinations are not citations.
function prose(node: ReturnType<typeof fromMarkdown>['children'][number]): string {
  if (node.type === 'text') return node.value
  if (!('children' in node)) return ' '
  const text = node.children.map(prose).join('')
  return node.type === 'paragraph' || node.type === 'heading' ? text + '\n' : text
}

export function mentionedItems(answer: string, items: Item[]): Item[] {
  if (!/#\d/.test(answer)) return []
  const index = new Map<string, Item | undefined>()
  for (const item of distinct(items)) {
    if (item.archived || !item.number || (item.kind !== 'Issue' && item.kind !== 'PullRequest')) continue
    const keys = ['#' + item.number]
    if (item.repo) keys.push(item.repo.nameWithOwner.toLowerCase() + '#' + item.number)
    // When two repositories share an issue number only the qualified keys remain usable.
    for (const key of keys) index.set(key, index.has(key) ? undefined : item)
  }
  if (!index.size) return []
  const text = fromMarkdown(answer)
    .children.map(prose)
    .join('\n')
    .replace(/\b(?:\w+:\/\/|www\.)[^\s，。；、]+/gi, ' ')
  const matches = new Set<Item>()
  for (const [, ref] of text.matchAll(/(?:^|[^\w./#@-])((?:[\w.-]+\/[\w.-]+)?#[1-9]\d*)(?![\w/#])/g)) {
    const item = index.get(ref.toLowerCase())
    if (item) matches.add(item)
  }
  return [...matches]
}
