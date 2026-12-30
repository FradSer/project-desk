import {fromMarkdown} from 'mdast-util-from-markdown'
import type {Item} from './model'
import {distinct} from './project'

type Node = ReturnType<typeof fromMarkdown>['children'][number]
const githubItem =
  /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/(issues|pull)\/([1-9]\d*)(?=[/?#]|$)/i

// Keep emphasis transparent and remember which visible numbers are part of link labels.
function prose(answer: string) {
  let text = ''
  const definitions = new Map<string, string>()
  const links = new Map<number, Extract<Node, {type: 'link' | 'linkReference'}>>()
  function read(node: Node) {
    if (node.type === 'text') text += node.value
    else if ('children' in node) {
      const start = text.length
      node.children.forEach(read)
      if (node.type === 'link' || node.type === 'linkReference') {
        for (const hash of text.slice(start).matchAll(/#/g)) links.set(start + hash.index, node)
      }
      if (node.type === 'paragraph' || node.type === 'heading') text += '\n'
    } else {
      if (node.type === 'definition' && !definitions.has(node.identifier))
        definitions.set(node.identifier, node.url)
      text += ' '
    }
  }
  fromMarkdown(answer).children.forEach(read)
  function destination(offset: number) {
    const link = links.get(offset)
    if (!link) return
    const url = link.type === 'link' ? link.url : definitions.get(link.identifier)
    return url?.match(githubItem)
  }
  // Mask URLs without shifting the offsets above.
  return {
    text: text.replace(/\b(?:\w+:\/\/|www\.)[^\s，。；、]+/gi, (url) => ' '.repeat(url.length)),
    destination,
  }
}

export function mentionedItems(answer: string, items: Item[]): Item[] {
  if (!answer.includes('#')) return []
  const index = new Map<string, Item | undefined>()
  for (const item of distinct(items)) {
    if (item.archived || !item.number || (item.kind !== 'Issue' && item.kind !== 'PullRequest')) continue
    const keys = ['#' + item.number]
    if (item.repo) {
      const repo = item.repo.nameWithOwner.toLowerCase()
      keys.push(repo + '#' + item.number, repo.split('/').pop() + '#' + item.number)
    }
    // When two repositories share an issue number only the qualified keys remain usable.
    for (const key of keys) index.set(key, index.has(key) ? undefined : item)
  }
  if (!index.size) return []
  const {text, destination} = prose(answer)
  const matches = new Set<Item>()
  for (const match of text.matchAll(/(?:^|[^\w./#@-])((?:(?:[\w.-]+\/)?[\w.-]+)?#[1-9]\d*)(?![\w/#])/g)) {
    const ref = match[1].toLowerCase()
    const target = destination(match.index + match[0].indexOf('#'))
    let item = index.get(ref)
    if (target) {
      const [, repo, path, number] = target
      const key = repo.toLowerCase() + '#' + number
      if (ref !== '#' + number && ref !== key && ref !== key.split('/')[1]) continue
      item = index.get(key)
      if (item?.kind !== (path.toLowerCase() === 'pull' ? 'PullRequest' : 'Issue')) continue
    }
    if (item) matches.add(item)
  }
  return [...matches]
}
