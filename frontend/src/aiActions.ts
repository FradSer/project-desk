import {addToProject, getItem, updateItems, type Edit} from './actions'
import {buildAIContext} from './aiContext'
import {PartialWriteError} from './githubWrite'
import type {Field, Item, Project, View} from './model'
import {fieldDate, fieldNumber, keyFor, mergeView} from './project'
import {dateChanges, range, roadmapDates, type Dates} from './roadmapDates'
import {sliceItems, viewResults, viewRows} from './viewRows'

export type ProjectChanges = {
  updates: {row: number; field: string; value: string}[]
  drafts: {title: string; body: string}[]
}

type ViewState = {selected?: string[]; slice?: string; expanded?: Set<string>; collapsed?: Set<string>}

function resolveValue(field: Field, text: string) {
  if (field.isIssueField || field.issueFieldId) throw Error('Only project fields can be changed.')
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

function snapshot(item: Item, field: Field, axes?: Dates) {
  // A one-sided edit also depends on the opposite value, iteration dates or read-only timestamp.
  const pair = axes?.some((f) => f.id === field.id) ? axes : undefined
  return JSON.stringify([
    item.contentId,
    item.kind,
    item.repo?.nameWithOwner,
    item.number,
    item.title,
    item.state,
    item.values[field.id],
    field,
    pair && [pair, pair.map((f) => item.values[f.id]), range(item, pair)],
  ])
}

function orderDates(
  project: Project,
  axes: Dates,
  updates: {id: string; field: Field; value: string | number}[],
) {
  for (const id of new Set(updates.map((t) => t.id))) {
    const indices = updates.flatMap((t, i) =>
      t.id === id && axes.some((f) => f.id === t.field.id) ? [i] : [],
    )
    if (!indices.length) continue
    const item = getItem(project, id)
    const draft = Object.fromEntries(indices.map((i) => [updates[i].field.id, String(updates[i].value)]))
    const ordered = dateChanges(item, axes, draft)
    if (ordered.length !== indices.length) throw Error('Review the roadmap fields and ask again.')

    // Validate each intermediate range too. GitHub may accept only the first mutation.
    const values = {...item.values}
    for (const {field} of ordered) {
      values[field.id] = draft[field.id]
      const span = range({...item, values}, axes)
      if (axes.some((f, i) => values[f.id] != null && !Number.isFinite(span[i])))
        throw Error('Refresh the project to check the roadmap dates.')
      const [start, end] = span
      if (start != null && end != null && end < start)
        throw Error('The end date must be on or after the start date.')
    }
    const [i, j] = indices
    if (j !== undefined && updates[i].field.id !== ordered[0].field.id) {
      const first = updates[i]
      updates[i] = updates[j]
      updates[j] = first
    }
  }
}

export function planChanges(
  project: Project,
  view: View,
  scope: {itemIds: string[]; fields: Field[]; positions?: Record<string, number[]>},
  changes: ProjectChanges,
  state: ViewState = {},
): {summary: {preview: string; detail: string}[]; edit: Edit} {
  const count = changes.updates.length + changes.drafts.length
  if (!count || count > 20) throw Error('Propose between 1 and 20 changes at a time.')
  const projectKey = keyFor(project)
  const base = project.views.find((v) => v.id === view.id)
  if (!base) throw Error('This view is no longer available.')
  const draft = structuredClone({base, edited: view})
  const {
    selected = [],
    slice,
    expanded = new Set<string>(),
    collapsed = new Set<string>(),
  } = structuredClone(state)
  const axesFor = (p: Project, v: View) =>
    v.layout === 'ROADMAP_LAYOUT' ? roadmapDates(p, v).fields : undefined
  const axes = axesFor(project, view)
  const seen = new Set<string>()
  const targets = changes.updates.map(({row, field: name, value: text}) => {
    if (!Number.isInteger(row) || row < 1 || row > scope.itemIds.length)
      throw Error('Only rows included in the shared data can be changed.')
    const id = scope.itemIds[row - 1]
    const item = getItem(project, id)
    const fields = scope.fields.filter((f) => f.name === name)
    if (fields.length !== 1) throw Error('Choose an editable field from the shared data.')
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
    const preview = `${label || where} · ${change}`
    const detail = `${where} · ${label ? label + ' ' : ''}${item.title}\n${change}`
    return {id, field, value, preview, detail, before: snapshot(item, field, axes)}
  })
  if (axes) orderDates(project, axes, targets)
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
    // Reapply unsaved view settings to the refreshed project. Row numbers can change,
    // so check eligibility by ID without retargeting any reviewed mutation.
    const current = p.views.find((v) => v.id === draft.base.id)
    if (!current) throw Error('This view is no longer available.')
    const latest = mergeView(current, draft, true)
    if (latest.filter !== draft.edited.filter || latest.slice !== draft.edited.slice)
      throw Error('The view filter changed. Review the latest data and ask again.')
    const results = viewResults(p, latest.filter, latest.sort)
    const items = sliceItems(results, p.fields, latest.slice, slice)
    const rows = viewRows(p, latest, items, expanded, collapsed)
    const fresh = buildAIContext(p, latest, rows.visibleItems, selected, true, rows.table?.order)
    const currentAxes = axesFor(p, latest)
    for (const {id, field, before} of targets) {
      const item = getItem(p, id)
      const fields = p.fields.filter((f) => f.name === field.name)
      if (
        !fresh.itemIds.includes(id) ||
        !fresh.fields.some((f) => f.id === field.id) ||
        fields.length !== 1 ||
        snapshot(item, fields[0], currentAxes) !== before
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
