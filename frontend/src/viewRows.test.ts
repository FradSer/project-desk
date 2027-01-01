import {expect, test} from 'bun:test'
import {sample} from './demo'
import {boardRows, selectRows, toggleSelection, viewRows} from './viewRows'

test('Table rows follow expanded parents in each group and never pull filtered items back in', () => {
  const p = sample()
  const parent = p.items[7],
    child = p.items[20],
    other = p.items[0]
  const view = {...p.views[0], group: 'Status'}
  const items = [child, parent, other]
  const open = new Set([parent.id])
  const folded = viewRows(p, view, items, new Set(), new Set())
  expect(folded.visibleItems).toEqual([other, parent])
  expect(folded.table?.detailItems).toEqual([other, child, parent])
  expect(viewRows(p, view, items, new Set(), new Set(['In Progress'])).table?.detailItems).toEqual([other])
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
  expect(result.table?.byRow).toEqual([b, a, a])
  expect(result.table?.rows.map((g) => g.offset)).toEqual([0, 2])
  expect(result.visibleItems).toEqual([b, a])
  const collapsed = viewRows(p, view, [b, a], new Set(), new Set(['mina']))
  expect(collapsed.visibleItems).toEqual([a])
  expect(collapsed.table?.rows[0]).toMatchObject({folded: true, count: 2, rows: []})
  expect(collapsed.table?.rows[1].offset).toBe(0)
})

test('Shift selection uses the clicked occurrence of a repeated row in either direction', () => {
  const p = sample()
  const [a, b, c] = p.items
  c.assignees = [...b.assignees]
  b.assignees = [...a.assignees]
  a.assignees.push(c.assignees[0])
  const view = {...p.views[0], group: 'Assignees'}
  const {order} = viewRows(p, view, [a, b, c], new Set(), new Set()).table!
  expect(order).toEqual([a.id, b.id, a.id, c.id])
  const anchor = {id: a.id, index: 2}
  expect(selectRows([a.id], order, 3, anchor)).toEqual([a.id, c.id])
  expect(selectRows([c.id], order, 2, {id: c.id, index: 3})).toEqual([c.id, a.id])
  expect(selectRows([a.id], order, 0, anchor)).toEqual([a.id, b.id])
  expect(selectRows([], order, 3, anchor)).toEqual([c.id])
  expect(selectRows([a.id], [a.id, c.id, b.id], 1, anchor)).toEqual([a.id, c.id])
})

test('Board and table selection preserves the order of the other items', () => {
  const ids = ['b', 'c', 'a']
  const remaining = toggleSelection(ids, 'c')
  expect(remaining).toEqual(['b', 'a'])
  expect(toggleSelection(remaining, 'c')).toEqual(['b', 'a', 'c'])
  expect(ids).toEqual(['b', 'c', 'a'])
})

test('Board cards follow column and global swimlane order, skipping hidden columns and duplicates', () => {
  const p = sample()
  const [a, b, c, d] = p.items
  c.assignees = [b.assignees[0], a.assignees[0]]
  const view = {...p.views[1], group: 'Assignees', hidden: ['Done']}
  const items = [b, a, c, d]
  const result = viewRows(p, view, items, new Set(), new Set())
  expect(result.board?.columns[0].laneRows.map((row) => row.items)).toEqual([[c], [a, c], []])
  expect(result.board?.cardFields.map((f) => f.name)).toEqual(['Labels', 'Priority', 'Estimate'])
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
  const roadmap = viewRows(p, view, items, new Set(), closed)
  expect(roadmap.visibleItems).toEqual([b])
  expect(roadmap.roadmapGroups?.[0]).toMatchObject({key: 'status/Todo', count: 2, folded: true, items: []})
  expect(roadmap.roadmapGroups?.[0].initial?.value).toBe('todo')
  expect(viewRows(p, view, items, new Set(), closed, true).visibleItems).toEqual(items)
})
