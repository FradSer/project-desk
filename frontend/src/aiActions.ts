import {addToProject, getItem, updateItems, type Edit} from './actions'
import {buildAIContext, editableProjectField} from './aiContext'
import {PartialWriteError} from './githubWrite'
import type {Field, Item, Project, View} from './model'
import {editable, fieldDate, fieldNumber, keyFor, mergeView} from './project'
import {range, roadmapDates, type Dates} from './roadmapDates'
import {currentViewRows, type ViewState} from './viewRows'

export type ProjectChanges = {
  updates: {row: number; field: string; value: string}[]
  drafts: {title: string; body: string}[]
}

type ReviewState = ViewState & {selected?: string[]}
type ReviewScope = {
  itemIds: readonly string[]
  fields: readonly Field[]
  positions?: Record<string, number[]>
  // Present only for project tools. An empty set allows drafts but no item updates.
  retrieved?: ReadonlySet<number>
}

function resolveValue(field: Field, text: string) {
  if (typeof text !== 'string' || !text.trim()) throw Error('A new field value is required.')
  switch (field.type) {
    case 'SINGLE_SELECT':
    case 'ITERATION': {
      const matches = field.options?.filter((o) => o.name === text)
      if (matches?.length !== 1 || !matches[0].id) throw Error(`Choose one listed option for ${field.name}.`)
      return matches[0].id
    }
    case 'NUMBER':
      return fieldNumber(text)
    case 'DATE':
      return fieldDate(text)
    default:
      throw Error('This field cannot be changed by AI.')
  }
}

// A project-wide date edit must respect every saved roadmap that uses this field.
function datePairs(p: Project, field: Field, view?: View) {
  if (field.type !== 'DATE' && field.type !== 'ITERATION') return []
  return (view ? [view] : p.views)
    .filter((v) => v.layout === 'ROADMAP_LAYOUT')
    .map((v) => roadmapDates(p, v).fields)
    .filter((pair) => pair.some((f) => f.id === field.id))
    .sort(([a, b], [c, d]) => a.id.localeCompare(c.id) || b.id.localeCompare(d.id))
}

function snapshot(item: Item, field: Field, pairs: Dates[]) {
  // A one-sided edit also depends on the opposite value, iteration dates or read-only timestamp.
  return JSON.stringify([
    item.contentId,
    item.kind,
    item.repo?.nameWithOwner,
    item.number,
    item.title,
    item.state,
    item.values[field.id],
    field,
    pairs.map((pair) => [pair, pair.map((f) => item.values[f.id]), range(item, pair)]),
  ])
}

function orderDates(
  project: Project,
  updates: {id: string; field: Field; value: string | number; pairs: Dates[]}[],
) {
  for (const id of new Set(updates.map((t) => t.id))) {
    const indices = updates.flatMap((t, i) => (t.id === id && t.pairs.length ? [i] : []))
    if (!indices.length) continue
    const item = getItem(project, id)
    const pending = indices.map((i) => updates[i])
    const values = {...item.values}
    // GitHub may accept only a prefix of the batch. Pick a safe next write even
    // when several roadmaps share an endpoint.
    for (const index of indices) {
      const next = pending.findIndex(({field, value, pairs}) => {
        const changed = {...item, values: {...values, [field.id]: value}}
        return pairs.every((pair) => {
          const span = range(changed, pair)
          if (pair.some((f, i) => changed.values[f.id] != null && !Number.isFinite(span[i])))
            throw Error('Refresh the project to check the roadmap dates.')
          const [start, end] = span
          return start == null || end == null || end >= start
        })
      })
      if (next === -1) throw Error('The end date must be on or after the start date.')
      const [update] = pending.splice(next, 1)
      updates[index] = update
      values[update.field.id] = update.value
    }
  }
}

function reviewView(project: Project, view: View, state: ReviewState) {
  const base = project.views.find((v) => v.id === view.id)
  if (!base) throw Error('This view is no longer available.')
  const draft = structuredClone({base, edited: view})
  const {selected = [], ...display} = structuredClone(state)
  // Keep unsaved settings on refresh. Check eligibility by ID without retargeting a reviewed edit.
  return (p: Project) => {
    const current = p.views.find((v) => v.id === draft.base.id)
    if (!current) throw Error('This view is no longer available.')
    const latest = mergeView(current, draft, true)
    if (latest.filter !== draft.edited.filter || latest.slice !== draft.edited.slice)
      throw Error('The view filter changed. Review the latest data and ask again.')
    const rows = currentViewRows(p, latest, display)
    return {view: latest, ...buildAIContext(p, latest, rows.visibleItems, selected, true, rows.table?.order)}
  }
}

export function planChanges(
  project: Project,
  view: View,
  scope: ReviewScope,
  changes: ProjectChanges,
  state: ReviewState = {},
): {summary: {preview: string; detail: string}[]; edit: Edit} {
  const count = changes.updates.length + changes.drafts.length
  if (!count || count > 20) throw Error('Propose between 1 and 20 changes at a time.')
  const projectKey = keyFor(project)
  const recheckView = scope.retrieved ? undefined : reviewView(project, view, state)
  const seen = new Set<string>()
  const targets = changes.updates.map(({row, field: name, value: text}) => {
    if (!Number.isInteger(row) || row < 1 || row > scope.itemIds.length)
      throw Error('Only rows included in the shared data can be changed.')
    if (scope.retrieved && !scope.retrieved.has(row))
      throw Error('Only items retrieved for this question can be changed.')
    const id = scope.itemIds[row - 1]
    const item = getItem(project, id)
    const fields = scope.fields.filter((f) => f.name === name)
    if (fields.length !== 1 || !editableProjectField(fields[0]))
      throw Error('Choose an editable field from the shared data.')
    const field = structuredClone(fields[0])
    const value = resolveValue(field, text)
    const old = item.values[field.id]
    const key = JSON.stringify([id, field.id])
    if (seen.has(key) || String(old) === String(value))
      throw Error(`Duplicate change to ${name} on row ${row}.`)
    seen.add(key)
    let from = old ?? 'No value'
    if (old != null && field.options?.length) {
      const option = field.options.find((o) => o.id === old)
      if (!option) throw Error(`Refresh the project to check the current value of ${name}.`)
      from = option.name
    }
    const to = typeof value === 'number' ? value : text
    const label = item.number ? (item.repo?.nameWithOwner ?? '') + '#' + item.number : ''
    const change = `${name} · ${from} → ${to}`
    const positions = scope.positions?.[id]
    const where = positions?.length
      ? `Table row${positions.length > 1 ? 's' : ''} ${positions.join(', ')}`
      : 'Snapshot row ' + row
    const preview = `${label || (scope.retrieved ? 'Draft · ' + item.title : where)} · ${change}`
    const title = `${label ? label + ' ' : ''}${item.title}`
    const detail = `${scope.retrieved ? 'Project item' : where} · ${title}\n${change}`
    const pairs = datePairs(project, field, recheckView ? view : undefined)
    const before = snapshot(item, field, pairs)
    return {id, field, value, preview, detail, pairs, before, updatedAt: item.updatedAt}
  })
  orderDates(project, targets)
  const summary = targets.map(({preview, detail}) => ({preview, detail}))
  const edits = targets.map(({id, field, value}) => updateItems([id], [{field, value}]))
  const titles = new Set<string>()
  for (const {title, body} of changes.drafts) {
    const name = title.trim()
    if (!name || typeof body !== 'string') throw Error('Each draft needs a title and a text body.')
    if (titles.has(name.toLowerCase())) throw Error('Each draft needs a unique title.')
    titles.add(name.toLowerCase())
    const preview = 'New draft · ' + name
    summary.push({preview, detail: body ? preview + '\n' + body : preview})
    // Never forward additional model arguments (repository IDs, parents) or implicit filter values.
    edits.push(addToProject({title: name, body}, {...view, filter: ''}))
  }

  function check(p: Project) {
    if (keyFor(p) !== projectKey || !p.canUpdate) throw Error('You cannot edit this project.')
    const fresh = recheckView?.(p)
    for (const {id, field, before, updatedAt} of targets) {
      const item = getItem(p, id)
      const fields = p.fields.filter((f) => f.name === field.name || f.id === field.id)
      if (
        item.archived ||
        !editable(field, item) ||
        (!fresh && item.updatedAt !== updatedAt) ||
        (fresh && (!fresh.itemIds.includes(id) || !fresh.fields.some((f) => f.id === field.id))) ||
        fields.length !== 1 ||
        snapshot(item, fields[0], datePairs(p, field, fresh?.view)) !== before
      )
        throw Error('An item or field changed. Review the latest data and ask again.')
    }
    if (p.items.some((i) => i.kind === 'DraftIssue' && titles.has(i.title.trim().toLowerCase())))
      throw Error('A draft with this title already exists.')
  }
  check(project)
  const edit: Edit = async (p, live) => {
    check(p)
    let saved = 0
    try {
      for (const apply of edits) {
        await apply(p, live)
        saved++
      }
    } catch (e) {
      if (live && saved)
        throw new PartialWriteError(`${saved} of ${count} changes saved. Refresh before retrying.`, e)
      throw e
    }
  }
  return {summary, edit}
}
