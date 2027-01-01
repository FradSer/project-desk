import type {Field, Item, Link, View} from './model'

const aliases = new Map([
  ['repository', 'repo'],
  ['labels', 'label'],
  ['assignees', 'assignee'],
  ['reviewer', 'reviewers'],
  ['issue-type', 'type'],
  ['linked-pr', 'linked-pull-requests'],
])

export function fieldQualifier(fieldName: string): string {
  const key = fieldName.trim().toLowerCase().replace(/\s+/g, '-')
  return aliases.get(key) ?? key
}

function linkName(link: Link): string {
  const repo = link.url.match(/\/([^/]+\/[^/]+)\/(?:issues|pull)\/\d+/)?.[1] ?? ''
  return `${repo}#${link.number}`
}

const DAY = 86_400_000

// Dates in a project have no time zone. Map timestamps to the user's calendar day.
function calendarDate(date: Date): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}

function timestamp(item: Item, key?: string) {
  if (key === 'created') return item.createdAt
  if (key === 'updated') return item.updatedAt
  if (key === 'closed') return item.closedAt
}

function values(item: Item, key: string, field?: Field): string[] {
  switch (key) {
    case 'title':
      return [item.title]
    case 'url':
      return item.url ? [item.url] : []
    case 'repo':
      return item.repo ? [item.repo.nameWithOwner] : []
    case 'assignee':
      return item.assignees.map((a) => a.login)
    case 'author':
      return item.author ? [item.author] : []
    case 'label':
      return item.labels.map((l) => l.name)
    case 'reviewers':
      return item.reviewers ?? []
    case 'milestone':
      return item.milestone ? [item.milestone.name] : []
    case 'type':
      return item.issueType ? [item.issueType.name] : []
    case 'parent-issue':
      return item.parent ? [linkName(item.parent)] : []
    case 'linked-pull-requests':
      return item.linked.map(linkName)
    case 'sub-issues-progress':
      return item.progress?.total ? [`${item.progress.completed}/${item.progress.total}`] : []
    case 'reason':
      return item.stateReason ? [item.stateReason.replaceAll('_', ' ')] : []
    case 'created':
    case 'updated':
    case 'closed': {
      const time = timestamp(item, key)
      return time ? [calendarDate(new Date(time))] : []
    }
  }
  const raw = field && item.values[field.id]
  if (!field || raw == null || raw === '') return []
  const ids = field.type === 'MULTI_SELECT' ? String(raw).split(',') : [String(raw)]
  return ids.map((id) => field.options?.find((o) => o.id === id)?.name ?? id)
}

function lookup(fields: Field[], key: string) {
  return fields.find((f) => fieldQualifier(f.name) === key)
}

// A view names a specific field. Only filter expressions treat names such as Author as qualifiers.
function column(name: string, fields: Field[]) {
  const exact = fields.find((f) => f.name === name)
  if (exact && ['SINGLE_SELECT', 'MULTI_SELECT', 'ITERATION'].includes(exact.type)) {
    const read = (item: Item) =>
      String(item.values[exact.id] ?? '')
        .split(',')
        .flatMap((id) => exact.options?.find((o) => o.id === id)?.name ?? [])
    return {field: exact, read}
  }
  if (exact && ['TEXT', 'NUMBER', 'DATE'].includes(exact.type))
    return {field: exact, read: (item: Item) => [String(item.values[exact.id] ?? '')].filter(Boolean)}
  const key = fieldQualifier(name)
  const field = exact ?? lookup(fields, key)
  return {field, key, read: (item: Item) => values(item, key, field)}
}

export function displayValues(item: Item, fieldName: string, fields: Field[]): string[] {
  return column(fieldName, fields).read(item)
}

type Term = {key: string; args: string[]; negative: boolean}

// Split only outside quotes, so label:"a,b",c and "start date":>=@today both work.
export function terms(filter: string) {
  const parsed: Term[] = []
  let key = '',
    value = '',
    quote = '',
    negative = false,
    escaped = false
  let args: string[] = []
  function flush() {
    if (value) args.push(value)
    if (args.length) parsed.push({key, args, negative})
    key = value = ''
    negative = false
    args = []
  }
  for (const char of filter) {
    if (escaped) {
      value += char
      escaped = false
    } else if (char === '\\') escaped = true
    else if (quote) {
      if (char === quote) quote = ''
      else value += char
    } else if ((char === '"' || char === "'") && (!value || /(?:[<>=]|\.\.)$/.test(value))) quote = char
    else if (/\s/.test(char)) flush()
    else if (char === '-' && !value && !key && !negative) negative = true
    else if (char === ':' && value && !key) {
      key = fieldQualifier(value)
      value = ''
    } else if (char === ',' && key) {
      if (value) args.push(value)
      value = ''
    } else value += char
  }
  flush()
  return parsed
}

function dateValue(text: string, today: number) {
  const relative = /^@today(?:([+-]\d+)([dw])?)?$/.exec(text)
  if (relative) return today + Number(relative[1] ?? 0) * (relative[2] === 'w' ? 7 : 1)
  if (!/^\d{4}-\d\d-\d\d$/.test(text)) return NaN
  const time = Date.parse(text)
  return isFinite(time) && new Date(time).toISOString().startsWith(text) ? time / DAY : NaN
}

function optionsFor(field?: Field) {
  const options = field?.options ?? []
  if (field?.type !== 'ITERATION') return options
  return [...options].sort((a, b) => (a.startDate ?? '').localeCompare(b.startDate ?? ''))
}

function iterationIndex(field: Field, today: number) {
  const options = optionsFor(field)
  const current = options.findIndex((o) => {
    const start = Date.parse(o.startDate ?? '') / DAY
    return start <= today && today < start + (o.duration ?? 0)
  })
  return (text: string) => {
    const keyword = /^@(current|next|previous)([+-]\d+)?$/.exec(text)
    if (keyword) {
      if (current < 0) return NaN
      const offset = keyword[1] === 'next' ? 1 : keyword[1] === 'previous' ? -1 : 0
      return current + offset + Number(keyword[2] ?? 0)
    }
    const index = options.findIndex((o) => o.name.toLowerCase() === text)
    return index < 0 ? NaN : index
  }
}

function comparison(text: string, parse: (s: string) => number) {
  const range = text.split('..')
  if (range.length === 2) {
    const low = range[0] === '*' ? -Infinity : parse(range[0])
    const high = range[1] === '*' ? Infinity : parse(range[1])
    return (value: string) => {
      const n = parse(value)
      return n >= low && n <= high
    }
  }
  const op = text.match(/^(?:[<>]=?|=)/)?.[0] ?? ''
  const n = parse(text.slice(op.length))
  switch (op) {
    case '<':
      return (value: string) => parse(value) < n
    case '<=':
      return (value: string) => parse(value) <= n
    case '>':
      return (value: string) => parse(value) > n
    case '>=':
      return (value: string) => parse(value) >= n
    default:
      return (value: string) => parse(value) === n
  }
}

function is(item: Item, kind: string) {
  switch (kind) {
    case 'issue':
      return item.kind === 'Issue'
    case 'pr':
      return item.kind === 'PullRequest'
    case 'draft':
      return item.kind === 'DraftIssue' || item.isDraft || item.state === 'DRAFT'
    case 'archived':
      return item.archived
    case 'closed':
      return item.state === 'CLOSED' || item.state === 'MERGED'
    case 'merged':
      return item.state === 'MERGED'
    case 'open':
      return (
        (item.kind === 'Issue' || item.kind === 'PullRequest') &&
        (item.state === 'OPEN' || item.state === 'DRAFT')
      )
    default:
      return false
  }
}

function textMatch(text: string) {
  const needle = text.replace(/^\*|\*$/g, '')
  if (text.startsWith('*'))
    return (v: string) => (text.endsWith('*') ? v.includes(needle) : v.endsWith(needle))
  return (v: string) => (text.endsWith('*') ? v.startsWith(needle) : v === needle)
}

function wordPrefix(needle: string) {
  // Match start-of-word prefixes, treating each ideograph as a potential word start.
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const prefix = new RegExp(`(?:^|[^\\p{L}\\p{N}]|\\p{Script=Han})${escaped}`, 'iu')
  return (text: string) => prefix.test(text)
}

export function filterItems(items: Item[], filter: string, fields: Field[], viewer: string): Item[] {
  const today = Date.parse(calendarDate(new Date())) / DAY
  const texts = fields.filter((f) => f.type === 'TEXT')
  const tests = terms(filter).map(({key, args, negative}) => {
    const field = lookup(fields, key)
    const alternatives = args.map((arg) => {
      const text = arg.toLowerCase()
      if (!key) {
        const matches = wordPrefix(text)
        return (i: Item) =>
          matches(i.title) ||
          (i.number && text === '#' + i.number) ||
          texts.some((f) => matches(String(i.values[f.id] ?? '')))
      }
      if (key === 'is') return (i: Item) => is(i, text)
      if (key === 'has' || key === 'no') {
        const name = fieldQualifier(text)
        const target = lookup(fields, name)
        return (i: Item) => values(i, name, target).length > 0 === (key === 'has')
      }
      if ((key === 'updated' || key === 'last-updated') && /^\d+days?$/.test(text)) {
        const threshold = today - parseInt(text, 10)
        return (i: Item) => Date.parse(calendarDate(new Date(i.updatedAt))) / DAY <= threshold
      }

      const relative = text === '@me' && ['assignee', 'reviewers', 'author'].includes(key)
      let matches = textMatch(relative ? viewer.toLowerCase() : text)
      if (field?.type === 'NUMBER') matches = comparison(text, (n) => (n.trim() ? Number(n) : NaN))
      if (field?.type === 'ITERATION') matches = comparison(text, iterationIndex(field, today))
      if (field?.type === 'DATE' || ['created', 'updated', 'closed'].includes(key))
        matches = comparison(text, (s) => dateValue(s, today))
      return (i: Item) => values(i, key, field).some((value) => matches(value.toLowerCase()))
    })
    return (item: Item) => alternatives.some((match) => match(item)) !== negative
  })
  return tests.length ? items.filter((item) => tests.every((test) => test(item))) : items
}

// Only a single, literal assignment can be inherited when adding to a filtered view.
export function initialValues(filter: string, fields: Field[]) {
  const today = Date.parse(calendarDate(new Date())) / DAY
  const parsed = terms(filter)
  const result: {field: Field; value: string | number}[] = []
  for (const {key, args, negative} of parsed) {
    if (!key || negative || args.length !== 1 || parsed.filter((t) => t.key === key).length !== 1) continue
    const field = lookup(fields, key)
    const text = args[0]
    if (!field || (field.isIssueField && !field.issueFieldId) || /[<>*]|\.\./.test(text)) continue
    let value: string | number | undefined
    if (field.type === 'TEXT') value = text
    if (field.type === 'NUMBER' && Number.isFinite(Number(text))) value = Number(text)
    if (field.type === 'SINGLE_SELECT' || field.type === 'MULTI_SELECT')
      value = field.options?.find((o) => o.name.toLowerCase() === text.toLowerCase())?.id
    if (field.type === 'ITERATION')
      value = optionsFor(field)[iterationIndex(field, today)(text.toLowerCase())]?.id
    if (field.type === 'DATE') {
      const date = new Date(dateValue(text.toLowerCase(), today) * DAY)
      if (isFinite(date.getTime())) value = date.toISOString().slice(0, 10)
    }
    if (value != null) result.push({field, value})
  }
  return result
}

const collator = new Intl.Collator(undefined, {numeric: true, sensitivity: 'base'})

export function sortItems(items: Item[], sort: View['sort'], fields: Field[]): Item[] {
  if (!sort.length) return items
  const columns = sort.map(({field: name, direction}) => {
    const {key, field, read} = column(name, fields)
    const options = optionsFor(field)
    function order(item: Item) {
      const time = timestamp(item, key)
      if (time) return Date.parse(time)
      if (key === 'sub-issues-progress' && item.progress?.total)
        return item.progress.completed / item.progress.total
      const value = read(item).join(', ')
      if (!value) return null
      if (field?.type === 'NUMBER') return Number(value)
      const rank = options.findIndex((o) => o.name === value)
      return rank < 0 ? value : rank
    }
    return {order, sign: direction === 'DESC' ? -1 : 1}
  })

  const rows = items.map((item) => ({item, keys: columns.map((c) => c.order(item))}))
  rows.sort((a, b) => {
    for (let i = 0; i < columns.length; i++) {
      const x = a.keys[i],
        y = b.keys[i]
      if (x === y) continue
      if (x == null || y == null) return x == null ? 1 : -1
      const cmp =
        typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y))
      if (cmp) return cmp * columns[i].sign
    }
    return 0
  })
  return rows.map((row) => row.item)
}

export function groupItems(items: Item[], fieldName: string, fields: Field[], includeEmpty = false) {
  if (!fieldName) return [{name: '', items}]
  const {field, read} = column(fieldName, fields)
  const groups = new Map<string, Item[]>()
  for (const option of optionsFor(field)) groups.set(option.name, [])
  const missing: Item[] = []
  for (const item of items) {
    const names = read(item)
    if (!names.length) missing.push(item)
    for (const name of new Set(names)) {
      if (!groups.has(name)) groups.set(name, [])
      groups.get(name)!.push(item)
    }
  }
  if (missing.length) groups.set('', missing)
  return Array.from(groups, ([name, items]) => ({name, items})).filter((g) => includeEmpty || g.items.length)
}

function tsvCell(value: string) {
  // Keep a single line per row and prevent user-authored text becoming a spreadsheet formula.
  const flat = value.replace(/[\t\r\n]+/g, ' ')
  if (/^\s*[=+@-]/.test(flat) && !Number.isFinite(Number(flat))) return "'" + flat
  return flat
}

export function exportTSV(items: Item[], columns: string[], fields: Field[]): string {
  const names = [...columns]
  const addURL = names.includes('Title') && !names.includes('URL')
  if (addURL) names.splice(names.indexOf('Title') + 1, 0, 'URL')
  const readers = names.map((name) =>
    addURL && name === 'URL' ? (item: Item) => [item.url ?? ''] : column(name, fields).read,
  )
  const rows = items.map((item) => readers.map((read) => read(item).join(', ')))
  return [names, ...rows].map((row) => row.map(tsvCell).join('\t')).join('\n') + '\n'
}
