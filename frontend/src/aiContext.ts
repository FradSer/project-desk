import {displayValues, fieldQualifier} from './filters'
import type {Field, Item, Project, View} from './model'
import {columnField} from './project'
import {day, range, roadmapDates, type Dates} from './roadmapDates'

function fieldValue(item: Item, field: Field) {
  const value = item.values[field.id]
  // Like table cells, resolve project options by ID. A field name can also be a filter alias.
  if (['SINGLE_SELECT', 'MULTI_SELECT', 'ITERATION'].includes(field.type))
    return String(value ?? '')
      .split(',')
      .map((id) => field.options?.find((o) => o.id === id)?.name)
      .filter(Boolean)
      .join(', ')
  if (field.type === 'NUMBER' || field.type === 'DATE') return String(value ?? '')
  return displayValues(item, field.name, [field]).join(', ')
}

function itemSummary(item: Item, row: number, fields: Field[], board: boolean, axes?: Dates) {
  const values: Record<string, string> = Object.create(null)
  for (const field of fields) {
    const value = fieldValue(item, field)
    if (value) values[field.name] = value
  }
  const {number, kind, state, title} = item
  // When Repository is hidden, board cards still identify issues by the short repository name.
  const repo = board && !values.Repository ? item.repo?.nameWithOwner.split('/').pop() : undefined
  let dates
  if (axes?.some((f) => f.type === 'ITERATION')) {
    const [start, end] = range(item, axes).map((d) =>
      d == null ? undefined : new Date(d * day).toISOString().slice(0, 10),
    )
    dates = {start, end}
  }
  return JSON.stringify({row, repo, number, kind, state, title, fields: values, dates})
}

function editScope(visible: Field[]) {
  const fields: Field[] = []
  const editableFields = []
  // Reserve room for items. Either offer a field with all of its choices or omit it entirely.
  let remaining = 6_000
  for (const field of visible) {
    const {name, type} = field
    if (field.isIssueField || field.issueFieldId) continue
    const choice = type === 'SINGLE_SELECT' || type === 'ITERATION'
    if (!choice && type !== 'DATE' && type !== 'NUMBER') continue
    const options = choice ? field.options?.map((o) => o.name) : undefined
    if (choice && (!options?.length || new Set(options).size !== options.length)) continue
    const entry = {name, type, options}
    const size = JSON.stringify(entry).length + 1
    if (size > remaining) continue
    remaining -= size
    fields.push(field)
    editableFields.push(entry)
  }
  return {fields, editableFields: editableFields.length ? editableFields : undefined}
}

export function buildAIContext(project: Project, view: View, items: Item[], selected: string[], tools = true) {
  const selection = new Set(selected)
  const board = view.layout === 'BOARD_LAYOUT'
  const column = board ? columnField(project, view) : undefined
  const rows = items.filter((item) => {
    if (item.archived || item.kind === 'Redacted' || (selection.size && !selection.has(item.id))) return false
    if (!board) return true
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
    axes: axes && {start: axes[0].name.slice(0, 512), end: axes[1].name.slice(0, 512)},
    editableFields,
  })
  const itemIds: string[] = []
  for (const item of rows) {
    const line = '\n' + itemSummary(item, itemIds.length + 1, shown, board, axes)
    if (text.length + line.length > 24_000) break
    text += line
    itemIds.push(item.id)
  }
  return {text, count: itemIds.length, total: rows.length, itemIds, fields}
}
