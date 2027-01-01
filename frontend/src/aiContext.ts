import {displayValues, fieldQualifier} from './filters'
import type {Field, Item, Project, View} from './model'
import {columnField} from './project'
import {day, range, roadmapDates, type Dates} from './roadmapDates'

export const summaryLimit = 24_000

export function summaryDescription(body: string) {
  return body.slice(0, summaryLimit).replace(/[\uD800-\uDBFF]$/, '')
}

export type ChatSource = {
  viewId: string
  viewName: string
  itemIds: string[]
  text: string
  selected?: string
  projectWide?: boolean
  offscreen?: boolean
}

export function sameSource(previous: ChatSource | undefined, next: ChatSource) {
  return (
    !!previous &&
    previous.viewId === next.viewId &&
    previous.projectWide === next.projectWide &&
    previous.offscreen === next.offscreen &&
    previous.selected === next.selected &&
    previous.text === next.text &&
    previous.itemIds.length === next.itemIds.length &&
    previous.itemIds.every((id, i) => id === next.itemIds[i])
  )
}

// Only orientation goes in the first request. Item IDs and row mappings stay
// inside the app and are bound to the project at the time of each question.
export function projectContext(project: Project, view: View): ReturnType<typeof buildAIContext> {
  const count = project.items.filter((i) => !i.archived && i.kind !== 'Redacted').length
  const text = JSON.stringify({
    scope: 'project',
    project: project.title.slice(0, 256),
    currentView: view.name.slice(0, 256),
  })
  return {text, count, total: count, itemIds: [], fields: [], positions: {}, descriptionTooLong: false}
}

function fieldValue(item: Item, field: Field, view: View) {
  // Match ItemLink labels. The repository in a link URL may be outside the selection.
  if (field.name === 'Linked pull requests') return item.linked.map((link) => '#' + link.number).join(', ')
  if (field.name === 'Parent issue' && item.parent) {
    const title =
      view.layout === 'TABLE_LAYOUT' && view.fields.includes(field.name) ? ' ' + item.parent.title : ''
    return '#' + item.parent.number + title
  }
  return displayValues(item, field.name, [field]).join(', ')
}

function itemSummary(
  item: Item,
  row: number,
  fields: Field[],
  view: View,
  axes?: Dates,
  tableRows?: number[],
) {
  const values: Record<string, string> = Object.create(null)
  for (const field of fields) {
    const value = fieldValue(item, field, view)
    if (value) values[field.name] = value
  }
  const {number, kind, state, title} = item
  // When Repository is hidden, board cards still identify issues by the short repository name.
  const repo =
    view.layout === 'BOARD_LAYOUT' && !values.Repository
      ? item.repo?.nameWithOwner.split('/').pop()
      : undefined
  let dates
  if (axes?.some((f) => f.type === 'ITERATION')) {
    const [start, end] = range(item, axes).map((d) =>
      d == null ? undefined : new Date(d * day).toISOString().slice(0, 10),
    )
    dates = {start, end}
  }
  return {row, tableRows, repo, number, kind, state, title, fields: values, dates}
}

export function editableProjectField(field: Field) {
  if (field.isIssueField || field.issueFieldId) return false
  if (field.type === 'DATE' || field.type === 'NUMBER') return true
  if (field.type !== 'SINGLE_SELECT' && field.type !== 'ITERATION') return false
  const options = field.options?.map((option) => option.name)
  return !!options?.length && new Set(options).size === options.length
}

function editScope(visible: Field[]) {
  const fields: Field[] = []
  const editableFields = []
  // Reserve room for items. Either offer a field with all of its choices or omit it entirely.
  let remaining = 6_000
  for (const field of visible) {
    const {name, type} = field
    if (!editableProjectField(field)) continue
    const choice = type === 'SINGLE_SELECT' || type === 'ITERATION'
    const options = choice ? field.options?.map((o) => o.name) : undefined
    const entry = {name, type, options}
    const size = JSON.stringify(entry).length + 1
    if (size > remaining) continue
    remaining -= size
    fields.push(field)
    editableFields.push(entry)
  }
  return {fields, editableFields: editableFields.length ? editableFields : undefined}
}

export function buildAIContext(
  project: Project,
  view: View,
  items: Item[],
  selected: string[] | {itemId: string; includeDescription?: boolean},
  tools = true,
  tableOrder?: string[],
) {
  const selection = new Set(Array.isArray(selected) ? selected : [selected.itemId])
  const includeDescription = !Array.isArray(selected) && selected.includeDescription
  const board = view.layout === 'BOARD_LAYOUT'
  const column = board ? columnField(project, view) : undefined
  const rows = items.filter((item) => {
    if (item.archived || item.kind === 'Redacted' || (selection.size && !selection.has(item.id))) return false
    if (!board || (!tools && !Array.isArray(selected))) return true
    if (!column) return false
    const name = displayValues(item, column.name, project.fields)[0] ?? ''
    return !view.hidden?.includes(name)
  })
  // Only the axes and group appear on a roadmap. Axes can be virtual timestamps.
  const axes = view.layout === 'ROADMAP_LAYOUT' ? roadmapDates(project, view).fields : undefined
  const visible = new Set(axes ? [view.group] : [...view.fields, view.group, column?.name])
  const displayed = new Set(axes)
  for (const field of project.fields) if (visible.has(field.name)) displayed.add(field)
  const shown = [...displayed].filter(
    (f) => !['TEXT', 'URL'].includes(f.type) && !['title', 'url'].includes(fieldQualifier(f.name)),
  )
  const {fields, editableFields} = editScope(project.canUpdate && tools ? shown : [])
  let text = JSON.stringify({
    project: project.title.slice(0, 512),
    view: view.name.slice(0, 512),
    layout: view.layout,
    total: rows.length,
    axes: axes && {start: axes[0].name.slice(0, 512), end: axes[1].name.slice(0, 512)},
    editableFields,
  })
  // Selection and grouping can give a single snapshot row multiple, nonconsecutive table positions.
  const positions: Record<string, number[]> = Object.create(null)
  if (view.layout === 'TABLE_LAYOUT' && tableOrder) {
    for (const [i, id] of tableOrder.entries()) (positions[id] ??= []).push(i + 1)
  }
  const itemIds: string[] = []
  let descriptionTooLong = false
  for (const item of rows) {
    const summary = itemSummary(item, itemIds.length + 1, shown, view, axes, positions[item.id])
    let line = '\n' + JSON.stringify(summary)
    if (includeDescription && item.body) {
      const full = '\n' + JSON.stringify({...summary, description: item.body})
      if (text.length + full.length <= 24_000) line = full
      else descriptionTooLong = true
    }
    if (text.length + line.length > 24_000) break
    text += line
    itemIds.push(item.id)
  }
  return {text, count: itemIds.length, total: rows.length, itemIds, fields, positions, descriptionTooLong}
}
