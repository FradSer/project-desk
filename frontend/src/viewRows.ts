import {displayValues, filterItems, groupItems, sortItems} from './filters'
import {groupValue} from './grouping'
import type {Field, Item, Project, View} from './model'
import {columnField, distinct, editable, groupedHierarchy, pickFields} from './project'

export function toggleSelection(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]
}

export type RowAnchor = {index: number; id: string}

// An item may appear in several groups. Slice by rendered row before deduplicating items.
export function selectRows(ids: string[], order: string[], index: number, anchor?: RowAnchor) {
  if (!anchor || order[anchor.index] !== anchor.id || !ids.includes(anchor.id))
    return toggleSelection(ids, order[index])
  const range = order.slice(Math.min(anchor.index, index), Math.max(anchor.index, index) + 1)
  return [...new Set([...ids, ...range])]
}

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

export type ViewState = {slice?: string; expanded?: Set<string>; collapsed?: Set<string>}

// Reapply the same local slice and disclosure state to newly fetched GitHub data.
export function currentViewRows(p: Project, view: View, state: ViewState = {}) {
  const {slice, expanded = new Set<string>(), collapsed = new Set<string>()} = state
  const matches = viewResults(p, view.filter, view.sort)
  return viewRows(p, view, sliceItems(matches, p.fields, view.slice, slice), expanded, collapsed)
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
  const cardFields = pickFields(p, view).filter(
    (f) => !['Assignees', 'Title', 'Repository', column.name].includes(f.name),
  )
  return {column, lane, lanes, columns, cardFields}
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
  const roadmap = !archive && view.layout === 'ROADMAP_LAYOUT'
  const field = archive ? undefined : p.fields.find((f) => f.name === view.group)
  const group = archive || (roadmap && !field) ? '' : (view.group ?? '')
  // Collapse once for rendering, keyboard navigation and shared project data.
  const groups = groupItems(items, group, p.fields).map(({name, items}) => {
    const key = roadmap && field ? field.id + '/' + name : name
    const folded = !!group && collapsed.has(key)
    return {
      key,
      name,
      folded,
      count: items.length,
      label: group && (name || 'No ' + group),
      initial: field && groupValue(field, name),
      items: folded ? [] : items,
    }
  })
  const members = distinct(groups.flatMap((g) => g.items))
  if (roadmap) return {roadmapGroups: groups, visibleItems: members}
  const hierarchy = !archive && view.hierarchy !== false
  // Keep repeated rows for keyboard navigation, but share each item only once.
  const byRow: Item[] = []
  const rows = groups.map(({items, ...g}) => {
    const entries = hierarchy
      ? groupedHierarchy(items, expanded)
      : items.map((item) => ({item, depth: 0, expandable: false}))
    const offset = byRow.length
    for (const row of entries) byRow.push(row.item)
    return {...g, offset, rows: entries}
  })
  const cols = pickFields(p, view)
  // A sub-issue can be opened from its parent even while its table row is folded.
  const detailItems = cols.length ? members : []
  const table = {group, rows, cols, detailItems, byRow, order: byRow.map((i) => i.id)}
  return {table, visibleItems: hierarchy && cols.length ? distinct(byRow) : detailItems}
}
