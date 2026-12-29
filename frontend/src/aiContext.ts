import {displayValues, fieldQualifier} from './filters'
import type {Field, Item, Project, View} from './model'
import {columnField} from './project'
import {roadmapDates} from './roadmapDates'

function itemSummary(item: Item, row: number, fields: Field[]) {
  const values: Record<string, string> = Object.create(null)
  for (const field of fields) {
    let names = displayValues(item, field.name, [field])
    // A missing option makes displayValues fall back to the raw GitHub ID.
    if (['SINGLE_SELECT', 'MULTI_SELECT', 'ITERATION'].includes(field.type))
      names = names.filter((name) => field.options?.some((o) => o.name === name))
    if (names.length) values[field.name] = names.join(', ')
  }
  const {number, kind, state, title} = item
  return JSON.stringify({row, number, kind, state, title, fields: values})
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
  const column = view.layout === 'BOARD_LAYOUT' ? columnField(project, view) : undefined
  const rows = items.filter((item) => {
    if (item.archived || item.kind === 'Redacted' || (selection.size && !selection.has(item.id))) return false
    if (view.layout !== 'BOARD_LAYOUT') return true
    if (!column) return false
    const name = displayValues(item, column.name, project.fields)[0] ?? ''
    return !view.hidden?.includes(name)
  })
  const visible = new Set([...view.fields, view.group, column?.name])
  if (view.layout === 'ROADMAP_LAYOUT') {
    for (const field of roadmapDates(project, view).fields) visible.add(field.name)
  }
  const shown = project.fields.filter(
    (f) =>
      visible.has(f.name) &&
      !['TEXT', 'URL'].includes(f.type) &&
      !['title', 'url'].includes(fieldQualifier(f.name)),
  )
  const {fields, editableFields} = editScope(project.canUpdate && tools ? shown : [])
  let text = JSON.stringify({
    project: project.title.slice(0, 512),
    view: view.name.slice(0, 512),
    editableFields,
  })
  const itemIds: string[] = []
  for (const item of rows) {
    const line = '\n' + itemSummary(item, itemIds.length + 1, shown)
    if (text.length + line.length > 24_000) break
    text += line
    itemIds.push(item.id)
  }
  return {text, count: itemIds.length, total: rows.length, itemIds, fields}
}
