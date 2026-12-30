import {displayValues, filterItems, groupItems, sortItems} from './filters'
import {groupValue} from './grouping'
import type {Field, Item, Project, View} from './model'
import {columnField, distinct, editable, groupedHierarchy, pickFields} from './project'

export function viewResults(p: Project, filter: string, sort: View['sort'], archive = false) {
  const current = p.items.filter((i) => i.archived === archive)
  const matches = filterItems(current, filter, p.fields, p.viewer.login)
  return archive ? matches : sortItems(matches, sort, p.fields)
}

export function sliceItems(items: Item[], fields: Field[], by?: string, slice?: string) {
  if (!by || slice === undefined) return items
  return items.filter((i) => {
    const values = displayValues(i, by, fields)
    return slice === '' ? !values.length : values.includes(slice)
  })
}

export function boardRows(p: Project, view: View, items: Item[], moving?: Item) {
  const column = columnField(p, view)
  if (!column) return
  const lane = p.fields.find((f) => f.name === view.group && f.id !== column.id)
  function groups(field: Field) {
    const result = groupItems(items, field.name, p.fields, true)
    if (!result.length || (moving && editable(field, moving) && !result.some((g) => !g.name)))
      result.push({name: '', items: []})
    return result
  }
  const lanes = lane ? groups(lane) : []
  const columns = groups(column).map(({name, items: members}) => {
    // All columns use the same swimlane order, even when a lane is empty in one column.
    let laneRows = [{name: '', items: members}]
    if (lane) {
      const grouped = new Map(groupItems(members, lane.name, p.fields).map((g) => [g.name, g.items]))
      laneRows = lanes.map((g) => ({name: g.name, items: grouped.get(g.name) ?? []}))
    }
    return {name, members, laneRows, hidden: view.hidden?.includes(name)}
  })
  return {column, lane, lanes, columns}
}

export function viewRows(
  p: Project,
  view: View,
  items: Item[],
  expanded: Set<string>,
  collapsed: Set<string>,
  archive = false,
) {
  if (!archive && view.layout === 'BOARD_LAYOUT') {
    const board = boardRows(p, view, items)
    const cards = board?.columns.flatMap((c) => (c.hidden ? [] : c.laneRows.flatMap((lane) => lane.items)))
    return {board, visibleItems: distinct(cards ?? [])}
  }
  const group = archive ? '' : view.group || ''
  const groupField = p.fields.find((f) => f.name === group)
  if (!archive && view.layout === 'ROADMAP_LAYOUT') {
    const groups = groupItems(items, groupField?.name ?? '', p.fields)
    const visible = groups.flatMap((g) => (collapsed.has(groupField?.id + '/' + g.name) ? [] : g.items))
    return {roadmapGroups: groups, visibleItems: distinct(visible)}
  }
  const rows = groupItems(items, group, p.fields).map((g) => ({
    ...g,
    initial: groupField && groupValue(groupField, g.name),
    rows:
      view.hierarchy !== false && !archive
        ? groupedHierarchy(g.items, expanded)
        : g.items.map((item) => ({item, depth: 0, expandable: false})),
  }))
  // Keyboard navigation counts every rendered occurrence, including multi-value groups.
  const visible = rows.flatMap((g) => (group && collapsed.has(g.name) ? [] : g.rows.map((r) => r.item)))
  const cols = pickFields(p, view)
  const table = {group, rows, cols, order: visible.map((i) => i.id)}
  return {table, visibleItems: cols.length ? distinct(visible) : []}
}
