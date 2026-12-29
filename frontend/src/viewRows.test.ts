import {expect, test} from 'bun:test'
import {sample} from './demo'
import {boardRows, viewRows} from './viewRows'

test('Table rows follow expanded parents in each group and never pull filtered items back in', () => {
  const p = sample()
  const parent = p.items[7],
    child = p.items[20],
    other = p.items[0]
  const view = {...p.views[0], group: 'Status'}
  const items = [child, parent, other]
  const open = new Set([parent.id])
  expect(viewRows(p, view, items, new Set(), new Set()).visibleItems).toEqual([other, parent])
  expect(viewRows(p, view, items, open, new Set(['Todo'])).visibleItems).toEqual([parent, child])
  expect(viewRows(p, view, [child], new Set(), new Set()).visibleItems).toEqual([child])
  const flat = viewRows(p, {...view, hierarchy: false}, items, open, new Set())
  expect(flat.visibleItems).toEqual([other, child, parent])
})

test('A repeated table item keeps both keyboard positions but appears once in the shared data', () => {
  const p = sample()
  const [a, b] = p.items
  a.assignees.push(b.assignees[0])
  const view = {...p.views[0], group: 'Assignees'}
  const result = viewRows(p, view, [b, a], new Set(), new Set())
  expect(result.table?.order).toEqual([b.id, a.id, a.id])
  expect(result.visibleItems).toEqual([b, a])
  expect(viewRows(p, view, [b, a], new Set(), new Set(['mina'])).visibleItems).toEqual([a])
})

test('Board cards follow column and global swimlane order, skipping hidden columns and duplicates', () => {
  const p = sample()
  const [a, b, c, d] = p.items
  c.assignees = [b.assignees[0], a.assignees[0]]
  const view = {...p.views[1], group: 'Assignees', hidden: ['Done']}
  const items = [b, a, c, d]
  const result = viewRows(p, view, items, new Set(), new Set())
  expect(result.board?.columns[0].laneRows.map((row) => row.items)).toEqual([[c], [a, c], []])
  expect(result.visibleItems).toEqual([c, a, b])
  const moving = boardRows(p, view, items, b)
  expect(moving?.columns.at(-1)).toMatchObject({name: '', members: []})
  expect(moving?.lanes.at(-1)).toMatchObject({name: '', items: []})
})

test('Roadmap collapse keys include the grouping field and archives always use a flat table', () => {
  const p = sample()
  const [a, b, c] = p.items
  const items = [b, c, a]
  const view = {...p.views[3], group: 'Status'}
  const closed = new Set(['status/Todo'])
  expect(viewRows(p, view, items, new Set(), new Set(['priority/Todo'])).visibleItems).toEqual([c, a, b])
  expect(viewRows(p, view, items, new Set(), closed).visibleItems).toEqual([b])
  expect(viewRows(p, view, items, new Set(), closed, true).visibleItems).toEqual(items)
})
