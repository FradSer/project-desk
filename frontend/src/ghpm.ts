import type {Item, Project, View} from './model'
import {fieldQualifier, filterItems, groupItems} from './filters'

export const ghpmSkills = [
  {id: 'ghpm-init', name: 'Project overview', local: true, hint: 'Explore fields and saved views'},
  {
    id: 'ghpm-status',
    name: 'Project health',
    local: true,
    hint: 'Optionally narrow the report with a filter or @login',
  },
  {
    id: 'ghpm-view',
    name: 'Explore views',
    local: true,
    hint: 'Enter a view name or a filter such as priority:High',
  },
  {
    id: 'ghpm-suggest',
    name: 'Suggest next task',
    local: false,
    hint: 'Add a constraint, such as “I have two hours”',
  },
  {id: 'ghpm-issue', name: 'Draft an issue', local: false, hint: 'Describe an issue to review in the editor'},
  {id: 'ghpm-work', name: 'Plan work', local: false, hint: 'Select an item or enter an issue number'},
] as const

export function ghpmCommand(text: string) {
  const [token] = text.trimStart().split(/\s/, 1)
  const skill = ghpmSkills.find((s) => '/' + s.id === token.toLowerCase())
  if (skill) return {...skill, argument: text.trimStart().slice(token.length).trim()}
}

export type GhpmCommand = NonNullable<ReturnType<typeof ghpmCommand>>

export function matchingViews(views: View[], query: string) {
  const normalize = (s: string) => s.toLowerCase().replace(/[\s_\p{P}]/gu, '')
  const needle = normalize(query)
  if (!needle || query.includes(':')) return query ? [] : views
  const exact = views.filter((v) => normalize(v.name) === needle)
  return exact.length ? exact : views.filter((v) => normalize(v.name).includes(needle))
}

// Prefer an explicit filter. Map a shorthand only when the project has one matching choice.
export function ghpmFilter(p: Project, query: string) {
  if (!query || query.includes(':')) return query
  if (/^@[\w-]+$/.test(query)) return 'assignee:' + (query === '@me' ? query : query.slice(1))
  const matches = p.fields.filter((f) => f.options?.some((o) => o.name.toLowerCase() === query.toLowerCase()))
  if (matches.length !== 1) return query
  return fieldQualifier(matches[0].name) + ':' + JSON.stringify(query)
}

// Reports run entirely on this device. Count all visible rows, even beyond the model's snapshot limit.
export function projectHealth(p: Project, visible: Item[], selected: string[], filter: string) {
  const ids = new Set(selected)
  const items = filterItems(
    visible.filter((i) => !i.archived && i.kind !== 'Redacted' && (!ids.size || ids.has(i.id))),
    filter,
    p.fields,
    p.viewer.login,
  )
  const status = p.fields.find((f) => f.name === 'Status')
  const groups = status ? groupItems(items, status.name, p.fields, true) : []
  const open = items.filter((i) => i.state !== 'CLOSED' && i.state !== 'MERGED')
  const active = new Set(groups.find((g) => /^in[ _-]?progress$/i.test(g.name))?.items)
  const owners = new Map<string, {login: string; count: number; active: number}>()
  for (const i of open)
    for (const {login} of i.assignees) {
      const owner = owners.get(login) ?? {login, count: 0, active: 0}
      owner.count++
      if (active.has(i)) owner.active++
      owners.set(login, owner)
    }
  return {
    total: items.length,
    open: open.length,
    unassigned: open.filter((i) => !i.assignees.length),
    status: groups.map((g) => ({name: g.name, count: g.items.length})),
    owners: [...owners.values()].sort((a, b) => b.active - a.active || b.count - a.count),
  }
}

// Only the title and body can be prefilled. The user chooses the repository in Add item.
export function issueDraft(reply: string) {
  const [first, ...body] = reply.trim().split(/\r?\n/)
  const title = first.replace(/^#{1,6}\s+/, '').trim()
  if (title && title.length <= 256) return {title, body: body.join('\n').trim()}
}
