import {expect, spyOn, test} from 'bun:test'
import {addToProject, updateItems} from './actions'
import * as bridge from './bridge'
import {sample} from './demo'
import {PartialWriteError} from './githubWrite'
import {groupValue, moveCard, placement} from './grouping'
import type {Field} from './model'
import {dateChanges} from './roadmapDates'

function example() {
  const p = sample()
  const field = (id: string) => p.fields.find((f) => f.id === id)!
  return {p, item: p.items[0], field}
}

test('explicit empty and numeric groups override filters and project defaults on add', async () => {
  const {p, field} = example()
  const view = {...p.views[1], filter: 'status:Done estimate:5'}
  const initial = [groupValue(field('status'), '')!, groupValue(field('points'), '0')!]
  await addToProject({title: 'Unscheduled'}, view, initial)(p, false)
  expect(p.items.at(-1)?.values).toEqual({points: 0})
  expect(groupValue(field('status'), 'In Progress')?.value).toBe('active')
  expect(groupValue(field('status'), 'Deleted option')).toBeUndefined()
  expect(groupValue(field('created'), '2025-01-01')).toBeUndefined()
})

test('manual card positions skip archived anchors and ignore either edge of the dragged card', () => {
  const [a, b, c, d] = sample().items
  b.archived = true
  const all = [a, b, c, d]
  expect(placement(all, [c], 0, d.id)).toBe(a.id)
  expect(placement(all, [a, c], 0, d.id)).toBeNull()
  expect(placement(all, [c, d], 2, a.id)).toBe(d.id)
  expect(placement(all, [a, c, d], 1, c.id)).toBeUndefined()
  expect(placement(all, [a, c, d], 2, c.id)).toBeUndefined()
  expect(placement(all, [c, d], 0, a.id)).toBeUndefined()
  expect(placement(all, [], 0, c.id)).toBeUndefined()
})

test('crossing lanes edits only the dragged membership and preflights read-only lanes', async () => {
  const {p, item, field} = example()
  const status = {field: field('status'), from: 'Todo', to: 'In Progress'}
  const lane = {...field('priority'), type: 'MULTI_SELECT'}
  p.fields[p.fields.indexOf(field('priority'))] = lane
  item.values.priority = 'high,low'
  await expect(
    moveCard(item.id, [status, {field: field('created'), from: '', to: '2025-01-01'}])(p, false),
  ).rejects.toThrow('read-only')
  expect(item.values.status).toBe('todo')
  await moveCard(item.id, [status, {field: lane, from: 'High', to: 'Medium'}])(p, false)
  expect(item.values.status).toBe('active')
  expect(item.values.priority).toBe('low,medium')
  await moveCard(item.id, [{field: lane, from: 'Low', to: ''}])(p, false)
  expect(item.values.priority).toBeUndefined()
})

test('issue-backed lane changes report partial completion if the column mutation fails', async () => {
  const {p, item, field} = example()
  item.assignees = [
    {id: 'a', login: 'a'},
    {id: 'b', login: 'b'},
  ]
  p.items[1].assignees = [{id: 'c', login: 'c'}]
  const graph = spyOn(bridge, 'graphql').mockImplementation(async <T>(query: string) => {
    if (query.includes('AddAssigneesToAssignable')) return {addAssigneesToAssignable: {}} as T
    if (query.includes('RemoveAssigneesFromAssignable')) return {removeAssigneesFromAssignable: {}} as T
    throw Error('Failed to update status')
  })
  try {
    await expect(
      moveCard(item.id, [
        {field: field('status'), from: 'Todo', to: 'Done'},
        {field: field('owner'), from: 'a', to: 'c'},
      ])(p, true),
    ).rejects.toBeInstanceOf(PartialWriteError)
    expect(graph).toHaveBeenCalledTimes(3)
    expect(item.assignees.map((a) => a.id)).toEqual(['b', 'c'])
    expect(item.values.status).toBe('todo')
  } finally {
    graph.mockRestore()
  }
})

test('date shifts preserve chronology after the first mutation and deduplicate shared endpoints', async () => {
  const {p, item, field} = example()
  item.values = {start: '2024-02-28', target: '2024-02-29'}
  const fields: [Field, Field] = [field('start'), field('target')]
  const forward = dateChanges(item, fields, {start: '2024-03-03', target: '2024-03-05'})
  expect(forward.map((c) => c.field.id)).toEqual(['target', 'start'])
  await updateItems([item.id], forward)(p, false)
  const back = dateChanges(item, fields, {start: '2024-02-28', target: '2024-02-29'})
  expect(back.map((c) => c.field.id)).toEqual(['start', 'target'])
  expect(dateChanges(item, [fields[0], fields[0]], {start: ''})).toEqual([{field: fields[0], value: null}])
  expect(dateChanges(item, fields, {target: '2024-03-05'})).toEqual([])
})
