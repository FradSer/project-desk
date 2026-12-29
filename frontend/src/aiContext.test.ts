import {expect, setSystemTime, test} from 'bun:test'
import {buildAIContext} from './aiContext'
import {sample} from './demo'

test('AI uses filtered rows in view order and never widens a stale or inaccessible selection', () => {
  const p = sample()
  const [a, b, c, restricted] = p.items
  restricted.kind = 'Redacted'
  const archived = p.items.at(-1)!
  const rows = [b, restricted, a, archived]
  const all = buildAIContext(p, p.views[0], rows, [])
  expect(all).toMatchObject({count: 2, total: 2, itemIds: [b.id, a.id]})
  const lines = all.text.split('\n')
  expect(JSON.parse(lines[1])).toMatchObject({row: 1, title: b.title})
  expect(JSON.parse(lines[2])).toMatchObject({row: 2, title: a.title})
  expect(all.text).not.toContain(b.id)
  const selected = buildAIContext(p, p.views[0], rows, [c.id, restricted.id, archived.id])
  expect(selected).toMatchObject({count: 0, total: 0, itemIds: []})
  expect(selected.text.split('\n')).toHaveLength(1)
})

test('AI omits bodies, text fields, URLs, hidden fields and unresolved IDs', () => {
  const p = sample()
  const item = p.items[0]
  item.url = 'https://example.org/private'
  item.values.points = 0
  item.values.status = 'unknown-id'
  item.values.source = item.url
  p.fields.push({id: 'source', name: 'Source', type: 'URL'}, {id: 'url', name: 'URL', type: 'STRING'})
  const view = {...p.views[0], fields: ['Title', 'Notes', 'Source', 'URL', 'Estimate', 'Priority', 'Status']}
  const result = buildAIContext(p, view, p.items, [item.id])
  expect(result).toMatchObject({count: 1, total: 1})
  expect(JSON.parse(result.text.split('\n')[1])).toEqual({
    row: 1,
    number: 102,
    kind: 'Issue',
    state: 'OPEN',
    title: item.title,
    fields: {Estimate: '0', Priority: 'High'},
  })
})

test('AI exposes visible project field choices and keeps the same snapshot across days', () => {
  const p = sample()
  p.fields.push(
    {id: 'sprint-id', name: 'Sprint', type: 'ITERATION', options: [{id: 'iteration-id', name: 'Spring'}]},
    {id: 'org1', name: 'Cost', type: 'NUMBER', isIssueField: true},
    {id: 'org2', name: 'Due', type: 'DATE', issueFieldId: 'linked'},
    {id: 'areas', name: 'Areas', type: 'MULTI_SELECT', options: [{id: 'j', name: 'App'}]},
  )
  const view = {...p.views[0], fields: ['Status', 'Estimate', 'Start date', 'Sprint', 'Cost', 'Due', 'Areas']}
  setSystemTime(new Date(2026, 2, 9, 0, 15))
  try {
    const {text, fields} = buildAIContext(p, view, p.items, [])
    expect(JSON.parse(text.split('\n')[0])).toEqual({
      project: 'Orbit',
      view: 'Overview',
      editableFields: [
        {name: 'Status', type: 'SINGLE_SELECT', options: ['Todo', 'In Progress', 'Done']},
        {name: 'Start date', type: 'DATE'},
        {name: 'Estimate', type: 'NUMBER'},
        {name: 'Sprint', type: 'ITERATION', options: ['Spring']},
      ],
    })
    expect(fields.map((f) => f.id)).toEqual(['status', 'start', 'points', 'sprint-id'])
    expect(fields.at(-1)).toBe(p.fields.find((f) => f.id === 'sprint-id'))
    expect(text).not.toContain('iteration-id')
    setSystemTime(new Date(2026, 2, 10, 0, 15))
    expect(buildAIContext(p, view, p.items, []).text).toEqual(text)
  } finally {
    setSystemTime()
  }
})

test('Read-only projects keep useful display values without offering any edits', () => {
  const p = sample()
  const noTools = buildAIContext(p, p.views[0], p.items, [], false)
  p.canUpdate = false
  const {text, fields} = buildAIContext(p, p.views[0], p.items, [])
  expect(noTools.text).toEqual(text)
  expect(noTools.fields).toEqual([])
  expect(fields).toEqual([])
  expect(JSON.parse(text.split('\n')[0])).not.toHaveProperty('editableFields')
  expect(JSON.parse(text.split('\n')[1]).fields.Status).toBe('Todo')
})

test('Oversized or ambiguous option lists are omitted from both edit scopes', () => {
  const p = sample()
  const status = p.fields.find((f) => f.name === 'Status')!
  status.options!.push({id: 'extra', name: 'a'.repeat(25_000)})
  const priority = p.fields.find((f) => f.name === 'Priority')!
  priority.options!.push({id: 'other', name: 'High'})
  const {text, fields} = buildAIContext(p, p.views[0], p.items, [])
  expect(fields.map((f) => f.name)).toEqual(['Estimate'])
  expect(JSON.parse(text.split('\n')[0]).editableFields).toEqual([{name: 'Estimate', type: 'NUMBER'}])
  expect(text.length).toBeLessThanOrEqual(24_000)
})

test('AI respects hidden board columns, including the empty column, and uses explicit roadmap axes', () => {
  const p = sample()
  const [a, b, c] = p.items
  delete c.values.status
  const board = {...p.views[1], fields: ['Title'], hidden: ['Todo', ''], group: 'Priority'}
  const result = buildAIContext(p, board, [a, b, c], [])
  expect(result).toMatchObject({count: 1, total: 1, itemIds: [b.id]})
  expect(result.fields.map((f) => f.name)).toEqual(['Status', 'Priority'])
  expect(JSON.parse(result.text.split('\n')[1]).fields).toEqual({Status: 'In Progress', Priority: 'High'})
  expect(buildAIContext(p, board, [a, b, c], [a.id]).count).toBe(0)
  const roadmap = buildAIContext(p, {...p.views[3], fields: ['Title']}, [a], [])
  const defaultAxes = buildAIContext(
    p,
    {...p.views[3], fields: ['Title'], start: undefined, end: undefined},
    [a],
    [],
  )
  expect(defaultAxes.text).toBe(roadmap.text)
  expect(roadmap.fields.map((f) => f.name)).toEqual(['Start date', 'Target date'])
  expect(JSON.parse(roadmap.text.split('\n')[1]).fields).toEqual({
    'Start date': a.values.start,
    'Target date': a.values.target,
  })
})

test('AI bounds the preview on complete records even with multiline titles', () => {
  const p = sample()
  const title = 'First line\n' + '長'.repeat(200)
  const items = Array.from({length: 200}, (_, i) => ({...p.items[0], id: String(i), title}))
  const {text, count, total, itemIds} = buildAIContext(p, p.views[0], items, [])
  expect(total).toBe(200)
  expect(count).toBeGreaterThan(0)
  expect(count).toBeLessThan(total)
  expect(text.length).toBeLessThanOrEqual(24_000)
  const lines = text.split('\n')
  expect(lines).toHaveLength(count + 1)
  expect(JSON.parse(lines.at(-1)!)).toMatchObject({title, row: count})
  expect(itemIds).toEqual(items.slice(0, count).map((item) => item.id))
})
