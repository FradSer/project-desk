import type {Actor, Choices, Field, Item, Layout, Option, Project, Target, View} from './model'
import {fieldQualifier} from './filters'

export const layouts: Record<Layout, string> = {
  TABLE_LAYOUT: 'Table',
  BOARD_LAYOUT: 'Board',
  ROADMAP_LAYOUT: 'Roadmap',
}
export const writableTypes = ['TEXT', 'SINGLE_SELECT', 'MULTI_SELECT', 'ITERATION', 'NUMBER', 'DATE']
export function fieldDate(value: number | string) {
  const date = String(value)
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    throw new Error('Enter a date in YYYY-MM-DD format.')
  return date
}
export function fieldNumber(value: number | string) {
  const number = Number(value)
  if (!String(value).trim() || !Number.isFinite(number)) throw new Error('Enter a valid number.')
  return number
}
export function editable(f: Field, i: Item) {
  if (i.kind === 'Redacted') return false
  const caps = i.permissions
  if (writableTypes.includes(f.type))
    return !f.isIssueField || (i.kind === 'Issue' && !!f.issueFieldId && caps?.fields !== false)
  if (f.name === 'Assignees') return caps?.assign !== false
  if (f.name === 'Type') return i.kind === 'Issue' && caps?.type !== false
  if (i.kind === 'DraftIssue') return false
  if (f.name === 'Milestone') return caps?.milestone !== false
  return f.name === 'Labels' && caps?.label !== false
}
export function parseTarget(input: string, user = false): Target & {viewNumber?: number} {
  const m = input
    .trim()
    .match(
      /^(?:https:\/\/github\.com\/(orgs|users)\/)?([a-z0-9][a-z0-9-]*)(?:\/projects\/|#|\/)(\d+)(?:\/views\/(\d+))?\/?(?:[?#].*)?$/i,
    )
  if (!m || +m[3] < 1 || +m[3] > 2147483647)
    throw Error('Enter a GitHub project URL or an owner and project number, such as owner#42.')
  return {
    owner: m[2],
    number: Number(m[3]),
    user: m[1] ? m[1].toLowerCase() === 'users' : user,
    viewNumber: m[4] ? Number(m[4]) : undefined,
  }
}
export function githubURL(href: string) {
  if (!/^https:\/\/(www\.)?github\.com(?:[/?#]|$)/i.test(href)) return
  const url = new URL(href)
  url.hostname = 'github.com'
  return url.href
}

export function urlFor(t: Target) {
  return `https://github.com/${t.user ? 'users' : 'orgs'}/${t.owner}/projects/${t.number}`
}
export const keyFor = (p: Project) => `desk:${p.viewer.id}:${p.id}`
export function stored<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key)
    return value ? (JSON.parse(value) as T) : fallback
  } catch {
    return fallback
  }
}
export function remember(key: string, value: unknown) {
  if (value === undefined) localStorage.removeItem(key)
  else localStorage.setItem(key, JSON.stringify(value))
}
// WebKit exposes getRandomValues even on a custom application scheme.
export const localId = () => 'local-' + crypto.getRandomValues(new Uint32Array(4)).join('-')
export const timestamp = () => new Date().toISOString()
export const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
export const qualifier = (name: string, value: string) => {
  const q = fieldQualifier(name)
  return value ? `${q}:${/[\s,"]/.test(value) ? JSON.stringify(value) : value}` : `no:${q}`
}
export const columnField = (p: Project, v: View) =>
  p.fields.find((f) => f.name === (v.column || 'Status')) ?? p.fields.find((f) => f.type === 'SINGLE_SELECT')
export const pickFields = (p: Project, v: View) =>
  v.fields.map((n) => p.fields.find((f) => f.name === n)).filter((f): f is Field => !!f)
export function blankView(p: Project, layout: Layout, name: string): View {
  return {
    id: localId(),
    number: Math.max(0, ...p.views.map((v) => v.number)) + 1,
    name,
    layout,
    filter: '',
    sort: [],
    fields: p.fields
      .filter((f) => ['Title', 'Status', 'Assignees', 'Labels', 'Repository'].includes(f.name))
      .map((f) => f.name),
    column: layout === 'BOARD_LAYOUT' ? 'Status' : undefined,
  }
}
export function reposition<T extends {id: string}>(rows: T[], id: string, afterId: string | null) {
  if (id === afterId) return rows
  const row = rows.find((i) => i.id === id)
  if (!row) return rows
  const out = rows.filter((i) => i.id !== id)
  const index = afterId === null ? -1 : out.findIndex((i) => i.id === afterId)
  out.splice(index + 1, 0, row)
  return out
}
export function ordered<T extends {id: string}>(rows: T[], ids: string[]): T[] {
  const byId = new Map(rows.map((r) => [r.id, r]))
  return [...ids.map((id) => byId.get(id)).filter((r): r is T => !!r), ...rows.filter((r) => !ids.includes(r.id))]
}
export type LocalView = Partial<
  Pick<
    View,
    'group' | 'column' | 'sort' | 'slice' | 'sum' | 'start' | 'end' | 'hidden' | 'limits' | 'widths' | 'hierarchy'
  >
> & {typeIndex?: number}
export function localSettings(view: View, previous?: View, old: LocalView = {}): LocalView {
  const out: LocalView = {...old}
  for (const key of [
    'group',
    'column',
    'sort',
    'slice',
    'sum',
    'start',
    'end',
    'hidden',
    'limits',
    'widths',
    'hierarchy',
  ] as const) {
    if (JSON.stringify(view[key]) === JSON.stringify(previous?.[key])) continue
    if (view[key] !== undefined) Object.assign(out, {[key]: view[key]})
    else if (key === 'group' || key === 'column' || key === 'slice') out[key] = ''
    else delete out[key]
  }
  if (!previous || previous.fields.indexOf('Type') !== view.fields.indexOf('Type'))
    out.typeIndex = view.fields.indexOf('Type')
  return out
}
export function prepare(p: Project, overrides: Record<string, LocalView> = {}, order: string[] = []): Project {
  // GitHub's Projects connection omits Issue.type even when the site displays it.
  const virtual = !p.fields.some((f) => f.name === 'Type')
  const fields = [...p.fields]
  if (virtual) fields.push({id: 'virtual-type', type: 'ISSUE_TYPE', name: 'Type'})
  const views: View[] = ordered(p.views, order).map((v) => {
    const {typeIndex, ...local} = overrides[v.id] ?? {}
    const restoreType = virtual && typeIndex !== undefined
    const names = ['Title', ...v.fields.filter((n) => n !== 'Title' && !(restoreType && n === 'Type'))]
    if (restoreType && typeIndex >= 0) names.splice(Math.max(1, typeIndex), 0, 'Type')
    return {...v, ...local, fields: names}
  })
  const result = {...p, fields, views}
  if (!views.length) views.push(blankView(result, 'TABLE_LAYOUT', 'All work'))
  return result
}
export function changeValue(item: Item, field: Field, value: string | number | null) {
  if (value == null || value === '') delete item.values[field.id]
  else item.values[field.id] = field.type === 'NUMBER' ? Number(value) : value
}
export function distinct<T extends {id: string}>(values: T[]) {
  return Array.from(new Map(values.map((x) => [x.id, x])).values())
}
// GitHub exposes linked repositories, but the default is a per-viewer preference.
export function repositoryOptions(p: Project, preferredId = stored(keyFor(p) + ':repository', '')) {
  const repos = distinct([...p.repositories, ...p.items.flatMap((i) => i.repo ?? [])])
  return {repos, defaultRepo: repos.find((r) => r.id === preferredId) ?? repos[0]}
}
export function choicesIn(p: Project): Choices {
  return {
    assignees: distinct([p.viewer, ...p.items.flatMap((i) => i.assignees)]),
    labels: distinct(p.items.flatMap((i) => i.labels)),
    issueTypes: distinct(p.items.flatMap((i) => (i.issueType ? [i.issueType] : []))),
    milestones: distinct(p.items.flatMap((i) => (i.milestone ? [i.milestone] : []))),
  }
}
export function valuesFor(actors: Actor[]): Option[] {
  return actors.map((a) => ({id: a.id, name: a.login}))
}
export function toLink(i: Item) {
  return {id: i.contentId, number: i.number!, title: i.title, state: i.state, url: i.url || ''}
}
export function aggregateChildren(p: Project) {
  for (const i of p.items) {
    const children = p.items.filter((c) => c.parent?.id === i.contentId)
    i.progress = children.length
      ? {total: children.length, completed: children.filter((c) => c.state === 'CLOSED').length}
      : undefined
  }
}
export function groupedHierarchy(rows: Item[], expanded: Set<string>) {
  const members = new Set(rows.map((i) => i.contentId))
  const result: {item: Item; depth: number; expandable: boolean}[] = []
  const seen = new Set<string>()
  const children = new Map<string, Item[]>()
  for (const i of rows) if (i.parent) children.set(i.parent.id, [...(children.get(i.parent.id) || []), i])
  function visit(i: Item, depth: number) {
    if (seen.has(i.id)) return
    seen.add(i.id)
    const nested = children.get(i.contentId) ?? []
    result.push({item: i, depth, expandable: !!nested.length})
    if (expanded.has(i.id)) for (const c of nested) visit(c, depth + 1)
  }
  for (const i of rows) if (!i.parent || !members.has(i.parent.id)) visit(i, 0)
  return result
}
export function humanDate(raw?: string) {
  if (!raw) return ''
  const d = new Date(raw.length === 10 ? raw + 'T12:00:00' : raw)
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
  })
}

// Drafts keep an editing baseline so a background refresh can merge unrelated
// changes without sending them back to GitHub as part of the next save.
export type ViewDraft = {base: View; edited: View}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
export function patchView(current: View, part: Partial<View>, draft?: ViewDraft): ViewDraft {
  const base = {...(draft?.base ?? current)}
  const edited = {...(draft?.edited ?? current), ...part}
  for (const key of Object.keys(part) as (keyof View)[]) {
    if (!draft || same(draft.base[key], draft.edited[key]) || same(part[key], current[key]))
      Object.assign(base, {[key]: current[key]})
  }
  return {base, edited}
}
export function mergeView(current: View, draft?: ViewDraft, save = false): View {
  if (!draft) return current
  // Keep the current object for a clean view, including edits reverted by the user or synced by GitHub.
  let result = current
  for (const key of Object.keys(draft.edited) as (keyof View)[]) {
    const value = draft.edited[key]
    if (same(value, draft.base[key]) || same(value, current[key])) continue
    if (save && !same(draft.base[key], current[key]))
      throw Error(`The view's ${key} changed on GitHub. Discard your view changes to see the latest version.`)
    if (result === current) result = {...current}
    Object.assign(result, {[key]: value})
  }
  return result
}
