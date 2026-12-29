import {displayValues} from './filters'
import type {Field, Item, Project, View} from './model'
import {editable} from './project'

export type Dates = [Field, Field]
export type Span = [number | undefined, number | undefined]
export const day = 86_400_000

export function roadmapDates(project: Project, view: View): {fields: Dates; available: Field[]} {
  const planned = project.fields.filter((f) => f.type === 'DATE' || f.type === 'ITERATION')
  const timestamps = ['Created', 'Updated', 'Closed'].map(
    (name) => project.fields.find((f) => f.name === name) ?? {id: name, name, type: name.toUpperCase()},
  )
  const available = [...planned, ...timestamps.filter((t) => !planned.includes(t))]
  const byName = (name?: string) => available.find((f) => f.name === name)
  const start = byName(view.start) ?? planned.find((f) => /^start/i.test(f.name)) ?? planned[0] ?? timestamps[0]
  const end =
    byName(view.end) ??
    planned.find((f) => /^(end|target|due)/i.test(f.name)) ??
    planned.find((f) => f.id !== start.id) ??
    planned[0] ??
    timestamps[1]
  return {fields: [start, end], available}
}

// Keep date-only values on calendar boundaries, including during DST transitions.
export function range(item: Item, [start, end]: Dates): Span {
  function endpoint(f: Field, last: boolean) {
    if (f.type === 'ITERATION') {
      const option = f.options?.find((o) => o.id === item.values[f.id])
      if (!option?.startDate || !Number.isFinite(Date.parse(option.startDate))) return
      return Date.parse(option.startDate) / day + (last ? Math.max(0, (option.duration ?? 1) - 1) : 0)
    }
    const raw = f.type === 'DATE' ? item.values[f.id] : displayValues(item, f.name, [f])[0]
    if (typeof raw === 'string' && Number.isFinite(Date.parse(raw))) return Math.floor(Date.parse(raw) / day)
  }
  return [endpoint(start, false), endpoint(end, true)]
}

// Each endpoint is a separate mutation. Extend the end first when moving
// beyond it so even a partially saved range stays in chronological order.
export function dateChanges(item: Item, fields: Dates, draft: Record<string, string>) {
  const changes = fields.flatMap((field, i) => {
    const value = draft[field.id]
    if (
      (i && field.id === fields[0].id) ||
      value == null ||
      !editable(field, item) ||
      (item.values[field.id] ?? '') === value
    )
      return []
    return [{field, value: value || null}]
  })
  if (changes.length === 2) {
    const [next] = range({...item, values: {...item.values, ...draft}}, fields)
    const [, previous] = range(item, fields)
    if (next != null && previous != null && next > previous) changes.reverse()
  }
  return changes
}
