import {expect, setSystemTime, test} from 'bun:test'
import {buildAIContext} from './aiContext'
import {sample} from './demo'
import {viewRows} from './viewRows'

test('An item chat shares one visible item and only includes its saved description by request', () => {
  const p = sample()
  const [issue, other] = p.items
  const target = {itemId: issue.id, includeDescription: true}
  issue.body = 'Acceptance criteria\n\n- Ship #103'
  other.body = 'Another description'
  const project = buildAIContext(p, p.views[0], p.items, [issue.id])
  const item = buildAIContext(p, p.views[0], p.items, {itemId: issue.id})
  expect(item.text).toBe(project.text)
  expect(item.text).not.toContain('Acceptance criteria')
  const shared = buildAIContext(p, p.views[0], p.items, target)
  expect(shared.itemIds).toEqual([issue.id])
  expect(JSON.parse(shared.text.split('\n')[1]).description).toBe(issue.body)
  expect(shared.text).not.toContain(other.body)
  expect(buildAIContext(p, p.views[0], [other], target).count).toBe(0)
  issue.archived = true
  expect(buildAIContext(p, p.views[0], p.items, target).count).toBe(0)
})

test('Oversized descriptions are flagged and leave the item preview intact', () => {
  const p = sample()
  const [issue] = p.items
  issue.body = '"'.repeat(12_000)
  const target = {itemId: issue.id, includeDescription: true}
  const context = buildAIContext(p, p.views[0], p.items, target)
  expect(context.descriptionTooLong).toBe(true)
  expect(context.text).toBe(buildAIContext(p, p.views[0], p.items, [issue.id]).text)
})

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

test('Selected rows keep their table numbers and consecutive snapshot positions', () => {
  const p = sample()
  const items = p.items.slice(0, 4)
  const selected = [items[3].id, items[1].id]
  const order = items.map((i) => i.id)
  const {text, itemIds} = buildAIContext(p, p.views[0], items, selected, true, order)
  expect(itemIds).toEqual([items[1].id, items[3].id])
  const [, first, second] = text.split('\n')
  expect(JSON.parse(first)).toMatchObject({number: 103, row: 1, tableRows: [2]})
  expect(JSON.parse(second)).toMatchObject({number: 105, row: 2, tableRows: [4]})
})

test('A selected item in multiple table groups has one snapshot row with every visible position', () => {
  const p = sample()
  const [a, b] = p.items
  a.assignees.push(b.assignees[0])
  const view = {...p.views[0], group: 'Assignees'}
  const {table, visibleItems} = viewRows(p, view, [b, a], new Set(), new Set())
  const {text, itemIds} = buildAIContext(p, view, visibleItems, [a.id], false, table?.order)
  expect(itemIds).toEqual([a.id])
  expect(JSON.parse(text.split('\n')[1])).toMatchObject({number: 102, row: 1, tableRows: [2, 3]})
})

test('Linked items use visible table labels without inferring repository names from URLs', () => {
  const p = sample()
  const issue = p.items[4]
  const child = p.items[20]
  issue.linked[0].url = 'https://github.com/OrbitLab/orbit-core/pull/117'
  child.parent!.url = 'https://github.com/OrbitLab/orbit-web/issues/109'
  const view = {...p.views[0], fields: ['Title', 'Linked pull requests', 'Parent issue']}
  const {text} = buildAIContext(p, view, p.items, [issue.id, child.id])
  const [, first, second] = text.split('\n')
  expect(JSON.parse(first).fields).toEqual({'Linked pull requests': '#117'})
  expect(JSON.parse(second).fields).toEqual({'Parent issue': '#109 ' + child.parent!.title})
  expect(text).not.toContain('OrbitLab')
  expect(text).not.toContain(issue.linked[0].title)
  const grouped = {...view, fields: ['Title'], group: 'Parent issue'}
  const groupText = buildAIContext(p, grouped, [child], []).text
  expect(JSON.parse(groupText.split('\n')[1]).fields['Parent issue']).toBe('#109')
  expect(groupText).not.toContain('OrbitLab')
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

test('Table and board choices use their own option IDs even when a field name is a filter alias', () => {
  const p = sample()
  const item = p.items[0]
  p.fields.push(
    {id: 'team', name: 'Author', type: 'SINGLE_SELECT', options: [{id: 'eng', name: 'Engineering'}]},
    {id: 'tags', name: 'Label', type: 'MULTI_SELECT', options: [{id: 'mobile', name: 'iOS'}]},
  )
  item.values.team = 'eng'
  item.values.tags = 'mobile,unresolved'
  const view = {...p.views[0], fields: ['Title', 'Author', 'Label']}
  const {text} = buildAIContext(p, view, [item], [])
  expect(JSON.parse(text.split('\n')[1]).fields).toEqual({Author: 'Engineering', Label: 'iOS'})
  const board = {...p.views[1], fields: ['Title', 'Label'], column: 'Author', hidden: ['Engineering']}
  expect(viewRows(p, board, [item], new Set(), new Set()).visibleItems).toEqual([])
  expect(buildAIContext(p, board, [item], []).count).toBe(0)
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
    const {text, fields, total} = buildAIContext(p, view, p.items, [])
    expect(JSON.parse(text.split('\n')[0])).toEqual({
      project: 'Orbit',
      view: 'Overview',
      layout: 'TABLE_LAYOUT',
      total,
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

test('AI respects hidden board columns, including the empty column', () => {
  const p = sample()
  const [a, b, c] = p.items
  delete c.values.status
  const board = {...p.views[1], fields: ['Title'], hidden: ['Todo', ''], group: 'Priority'}
  const result = buildAIContext(p, board, [a, b, c], [])
  expect(result).toMatchObject({count: 1, total: 1, itemIds: [b.id]})
  expect(result.fields.map((f) => f.name)).toEqual(['Status', 'Priority'])
  expect(JSON.parse(result.text.split('\n')[1]).fields).toEqual({Status: 'In Progress', Priority: 'High'})
  expect(buildAIContext(p, board, [a, b, c], [a.id]).count).toBe(0)
  const focused = buildAIContext(p, board, p.items, {itemId: a.id}, false)
  expect(focused.itemIds).toEqual([a.id])
  expect(focused.fields).toEqual([])
  expect(focused.text).not.toContain(b.title)
  expect(buildAIContext(p, board, p.items, [a.id], false).count).toBe(0)
})

test('Board cards show short repository names unless the full Repository field is visible', () => {
  const p = sample()
  const [a, , b] = p.items
  b.number = a.number
  const view = {...p.views[1], fields: ['Title']}
  const cards = buildAIContext(p, view, [a, b], [])
  const rows = cards.text.split('\n').map((line) => JSON.parse(line))
  expect(rows[0].layout).toBe('BOARD_LAYOUT')
  expect(rows[1].repo).toBe('orbit-desktop')
  expect(rows[2].repo).toBe('orbit-web')
  expect(cards.text).not.toContain('OrbitLab')
  const full = buildAIContext(p, {...view, fields: ['Title', 'Repository']}, [a], [])
  expect(JSON.parse(full.text.split('\n')[1]).fields.Repository).toBe('OrbitLab/orbit-desktop')
  const table = buildAIContext(p, {...view, layout: 'TABLE_LAYOUT'}, [a], [])
  expect(table.text).not.toContain('orbit-desktop')
})

test('Roadmap snapshots bind to the active layout and ordered axes, excluding unused table fields', () => {
  const p = sample()
  const [a] = p.items
  const view = {...p.views[3], fields: [...p.views[3].fields, 'Priority', 'Estimate']}
  const roadmap = buildAIContext(p, view, [a], [])
  const defaultAxes = buildAIContext(p, {...view, start: undefined, end: undefined}, [a], [])
  expect(defaultAxes.text).toBe(roadmap.text)
  expect(JSON.parse(roadmap.text.split('\n')[0])).toMatchObject({
    layout: 'ROADMAP_LAYOUT',
    axes: {start: 'Start date', end: 'Target date'},
  })
  expect(roadmap.fields.map((f) => f.name)).toEqual(['Start date', 'Target date'])
  expect(JSON.parse(roadmap.text.split('\n')[1]).fields).toEqual({
    'Start date': a.values.start,
    'Target date': a.values.target,
  })
  const reversed = buildAIContext(p, {...view, start: view.end, end: view.start}, [a], [])
  expect(reversed.text).not.toEqual(roadmap.text)
  const grouped = buildAIContext(p, {...view, group: 'Priority'}, [a], [])
  expect(JSON.parse(grouped.text.split('\n')[1]).fields.Priority).toBe('High')
  expect(grouped.fields.map((f) => f.name)).toContain('Priority')
})

test('Roadmaps retain synthetic timestamp axes even if the project has no corresponding fields', () => {
  const p = sample()
  const [item] = p.items
  p.fields = p.fields.filter((f) => !['DATE', 'CREATED', 'UPDATED'].includes(f.type))
  item.createdAt = new Date(2028, 2, 1, 12).toISOString()
  item.updatedAt = new Date(2028, 2, 4, 12).toISOString()
  const {text, fields} = buildAIContext(p, p.views[3], [item], [])
  expect(JSON.parse(text.split('\n')[0]).axes).toEqual({start: 'Created', end: 'Updated'})
  expect(JSON.parse(text.split('\n')[1]).fields).toEqual({Created: '2028-03-01', Updated: '2028-03-04'})
  expect(fields).toEqual([])
})

test('A roadmap using one iteration for both axes includes the dates shown on its bar', () => {
  const p = sample()
  const [item] = p.items
  const option = {id: 's1', name: 'Next', startDate: '2028-02-27', duration: 4}
  p.fields.push({id: 'sprint', name: 'Sprint', type: 'ITERATION', options: [option]})
  item.values.sprint = 's1'
  const view = {...p.views[3], start: 'Sprint', end: 'Sprint'}
  const {text, fields} = buildAIContext(p, view, [item], [])
  expect(fields.map((f) => f.name)).toEqual(['Sprint'])
  expect(JSON.parse(text.split('\n')[1])).toMatchObject({
    fields: {Sprint: 'Next'},
    dates: {start: '2028-02-27', end: '2028-03-01'},
  })
  option.duration = 7
  expect(buildAIContext(p, view, [item], []).text).not.toEqual(text)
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
  expect(JSON.parse(lines[0]).total).toBe(200)
  expect(JSON.parse(lines.at(-1)!)).toMatchObject({title, row: count})
  expect(itemIds).toEqual(items.slice(0, count).map((item) => item.id))
  const start = 'A'.repeat(25_000)
  p.fields.push({id: 'long', name: start, type: 'DATE'})
  const roadmap = buildAIContext(p, {...p.views[3], start}, [], [])
  expect(roadmap.text.length).toBeLessThanOrEqual(24_000)
})
