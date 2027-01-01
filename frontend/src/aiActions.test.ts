import {afterEach, expect, mock, spyOn, test} from 'bun:test'
import {planChanges, type ProjectChanges} from './aiActions'
import {buildAIContext} from './aiContext'
import * as bridge from './bridge'
import {sample} from './demo'
import {PartialWriteError} from './githubWrite'
import type {View} from './model'
import {roadmapDates} from './roadmapDates'

afterEach(() => mock.restore())

function example() {
  const p = sample()
  const [a, b] = p.items
  const view = {...p.views[0], filter: 'priority:High'}
  const scope = buildAIContext(p, view, [b, a], [])
  const changes: ProjectChanges = {
    updates: [
      {row: 1, field: 'Status', value: 'Done'},
      {row: 2, field: 'Estimate', value: '0'},
    ],
    drafts: [{title: 'Prepare release notes', body: 'Review changes.\n- [ ] Confirm dates'}],
  }
  return {p, a, b, view, scope, changes}
}

function projectExample() {
  const p = sample()
  const items = p.items.filter((i) => !i.archived && i.kind !== 'Redacted')
  const scope = {itemIds: items.map((i) => i.id), fields: p.fields, retrieved: new Set<number>()}
  const view = p.views[2] // The first item is assigned and the view hides its status.
  const changes = {updates: [{row: 1, field: 'Status', value: 'Done'}], drafts: []}
  return {p, items, view, scope, changes}
}

test('project proposals require this turn’s results and bind off-screen items to their reviewed IDs', async () => {
  const {p, items, view, scope, changes} = projectExample()
  const plan = () => planChanges(p, view, scope, changes)
  expect(() => plan()).toThrow('retrieved')
  scope.retrieved.add(2)
  expect(() => plan()).toThrow('retrieved')
  scope.retrieved.add(1)
  const send = spyOn(bridge, 'graphql').mockResolvedValue({updateProjectV2ItemFieldValue: {}})
  const {edit, summary} = plan()
  expect(send).not.toHaveBeenCalled()
  expect(summary[0].preview).toBe('OrbitLab/orbit-desktop#102 · Status · Todo → Done')
  expect(summary[0].detail).toContain(items[0].title)
  expect(summary[0].detail).not.toContain('Snapshot row')
  scope.itemIds.reverse()
  const fresh = structuredClone(p)
  fresh.items.reverse()
  fresh.views.splice(2, 1)
  await edit(fresh, true)
  expect(send).toHaveBeenCalledTimes(1)
  expect(send.mock.calls[0][1]?.input).toMatchObject({itemId: items[0].id, fieldId: 'status'})
})

test('project approval checks the entire batch before writing, even for retrieved items', async () => {
  const {p, view, scope, changes} = projectExample()
  changes.updates.push({...changes.updates[0], row: 2})
  scope.retrieved.add(1)
  expect(() => planChanges(p, view, scope, changes)).toThrow('retrieved')
  scope.retrieved.add(2)
  const {edit} = planChanges(p, view, scope, changes)
  const send = spyOn(bridge, 'graphql').mockRejectedValue(Error('Unexpected write'))
  for (const change of [
    (q: typeof p) => (q.canUpdate = false),
    (q: typeof p) => (q.viewer.id = 'other'),
    (q: typeof p) => (q.id = 'other'),
    (q: typeof p) => (q.items[1].contentId = 'replaced'),
    (q: typeof p) => (q.items[1].updatedAt = '2029-05-26T03:00:00Z'),
    (q: typeof p) => (q.items[1].values.status = 'todo'),
    (q: typeof p) => (q.items[1].archived = true),
    (q: typeof p) => (q.items[1].kind = 'Redacted'),
    (q: typeof p) => q.items.splice(1, 1),
    (q: typeof p) => q.fields.push({...q.fields[2], id: 'duplicate'}),
    (q: typeof p) => q.fields.push({...q.fields[2], name: 'Other'}),
    (q: typeof p) => (q.fields[2].isIssueField = true),
    (q: typeof p) => (q.fields[2].id = 'replacement'),
  ]) {
    const fresh = structuredClone(p)
    change(fresh)
    await expect(Promise.resolve(edit(fresh, true))).rejects.toThrow()
  }
  expect(send).not.toHaveBeenCalled()
})

test('project proposals name draft targets and can create the first draft without any item reads', async () => {
  const {p, items, view, scope, changes} = projectExample()
  const row = items.findIndex((i) => i.kind === 'DraftIssue') + 1
  scope.retrieved.add(row)
  changes.updates[0].row = row
  const plan = planChanges(p, view, scope, changes)
  expect(plan.summary[0].preview).toContain(items[row - 1].title)
  p.items = []
  p.views = []
  const drafts = [{title: 'First task', body: 'Review.'}]
  const first = planChanges(p, view, {...scope, itemIds: [], retrieved: new Set()}, {updates: [], drafts})
  expect(p.items).toHaveLength(0)
  await first.edit(p, false)
  expect(p.items).toHaveLength(1)
  expect(p.items[0].title).toBe('First task')
  await expect(Promise.resolve(first.edit(p, false))).rejects.toThrow('already exists')
})

test('project updates honor roadmap ranges from other views and recheck the opposite date', async () => {
  const {p, items, view, scope} = projectExample()
  const item = items[0]
  item.values.start = '2028-03-10'
  item.values.target = '2028-03-14'
  scope.retrieved.add(1)
  const updates = [
    {row: 1, field: 'Start date', value: '2028-03-18'},
    {row: 1, field: 'Target date', value: '2028-03-24'},
  ]
  expect(() => planChanges(p, view, scope, {updates: updates.slice(0, 1), drafts: []})).toThrow('end date')
  const move = planChanges(p, view, scope, {updates, drafts: []})
  expect(move.summary[0].preview).toContain('Target date')
  const extend = planChanges(p, view, scope, {updates: updates.slice(1), drafts: []})
  const stale = structuredClone(p)
  stale.items[0].values.start = '2028-03-25'
  await expect(Promise.resolve(extend.edit(stale, false))).rejects.toThrow('changed')
  await move.edit(p, false)
  expect(item.values).toMatchObject({start: '2028-03-18', target: '2028-03-24'})
})

test('an approved move keeps both roadmaps valid when a shared endpoint changes', async () => {
  const {p, items, view, scope} = projectExample()
  scope.retrieved.add(1)
  Object.assign(items[0].values, {start: '2028-03-10', review: '2028-03-12', target: '2028-03-14'})
  p.fields.push({id: 'review', type: 'DATE', name: 'Review date'})
  p.views.push({...p.views[3], id: 'second', start: 'Review date'})
  p.views[3].end = 'Review date'
  const updates = ['Start date', 'Review date', 'Target date'].map((field, i) => ({
    row: 1,
    field,
    value: '2028-04-0' + (i + 1),
  }))
  const {edit} = planChanges(p, view, scope, {updates, drafts: []})
  p.views.reverse()
  const send = spyOn(bridge, 'graphql').mockResolvedValue({updateProjectV2ItemFieldValue: {}})
  await edit(p, true)
  expect(send.mock.calls.map(([, vars]) => vars?.input)).toMatchObject([
    {fieldId: 'target'},
    {fieldId: 'review'},
    {fieldId: 'start'},
  ])
})

test('AI plans bind to the displayed rows and show every change before applying it locally', async () => {
  const {p, a, b, view, scope, changes} = example()
  const plan = planChanges(p, view, scope, changes)
  expect(plan.summary).toHaveLength(3)
  expect(plan.summary[0].preview).toBe('OrbitLab/orbit-desktop#103 · Status · In Progress → Done')
  expect(plan.summary[0].detail).toContain('Snapshot row 1 · OrbitLab/orbit-desktop#103')
  expect(plan.summary[0].detail).toContain(b.title)
  expect(plan.summary[0].detail).toContain('In Progress → Done')
  expect(plan.summary[1].detail).toContain('3 → 0')
  expect(plan.summary[2].preview).toBe('New draft · Prepare release notes')
  expect(plan.summary[2].detail).toContain(changes.drafts[0].body)
  expect(b.values.status).toBe('active')
  changes.drafts[0].title = 'Unreviewed title'
  scope.itemIds.reverse()
  await plan.edit(p, false)
  expect(b.values.status).toBe('done')
  expect(a.values.points).toBe(0)
  expect(p.items.at(-1)).toMatchObject({kind: 'DraftIssue', title: 'Prepare release notes'})
  expect(p.items.at(-1)?.values.priority).toBeUndefined()
})

test('review shows the selected table position while applying the corresponding snapshot row', async () => {
  const p = sample()
  const view = p.views[0]
  const selected = [p.items[1].id, p.items[3].id]
  const scope = buildAIContext(
    p,
    view,
    p.items,
    selected,
    true,
    p.items.map((i) => i.id),
  )
  const changes = {updates: [{row: 1, field: 'Status', value: 'Done'}], drafts: []}
  const proposal = planChanges(p, view, scope, changes, {selected})
  expect(proposal.summary[0].detail).toContain('Table row 2 · OrbitLab/orbit-desktop#103')
  const before = structuredClone(p.items[3])
  await proposal.edit(p, false)
  expect(p.items[1].values.status).toBe('done')
  expect(p.items[3]).toEqual(before)
})

test('AI accepts real dates and iteration names and rejects invalid or ambiguous choices', async () => {
  const {p, a} = example()
  const view = p.views[3]
  a.values.start = '2028-02-01'
  a.values.target = '2028-03-01'
  view.group = 'Sprint'
  const options = [{id: 's2', name: 'Next'}]
  p.fields.push({id: 'iteration', name: 'Sprint', type: 'ITERATION', options})
  const scope = buildAIContext(p, view, [a], [])
  const plan = (field: string, value: string) =>
    planChanges(p, view, scope, {updates: [{row: 1, field, value}], drafts: []})
  expect(() => plan('Start date', '2027-02-29')).toThrow()
  expect(() => plan('Sprint', 's2')).toThrow()
  await plan('Start date', '2028-02-29').edit(p, false)
  await plan('Sprint', 'Next').edit(p, false)
  expect(a.values).toMatchObject({start: '2028-02-29', iteration: 's2'})
  options.push({id: 's3', name: 'Next'})
  delete a.values.iteration
  expect(() => plan('Sprint', 'Next')).toThrow()
})

function schedule() {
  const p = sample()
  const item = p.items[0]
  item.values.start = '2028-03-10'
  item.values.target = '2028-03-14'
  const view = p.views[3]
  const plan = (...values: [string, string][]) => {
    const scope = buildAIContext(p, view, [item], [])
    const updates = values.map(([field, value]) => ({row: 1, field, value}))
    return planChanges(p, view, scope, {updates, drafts: []})
  }
  return {p, item, view, plan}
}

test('AI checks the final range on the actual roadmap axes, including implicit and read-only fields', () => {
  const {p, item, view, plan} = schedule()
  delete view.start
  delete view.end
  expect(roadmapDates(p, view).fields.map((f) => f.name)).toEqual(['Start date', 'Target date'])
  expect(() => plan(['Start date', '2028-03-15'])).toThrow('end date')
  expect(() => plan(['Target date', '2028-03-09'])).toThrow('end date')
  expect(() => plan(['Start date', '2028-03-20'], ['Target date', '2028-03-19'])).toThrow('end date')
  expect(plan(['Start date', '2028-03-14']).summary).toHaveLength(1)
  view.start = 'Created'
  item.createdAt = '2028-03-08T12:00:00Z'
  expect(() => plan(['Target date', '2028-03-06'])).toThrow('end date')
  expect(() => plan(['Start date', '2028-04-01'])).toThrow('editable field')
  view.layout = 'TABLE_LAYOUT'
  expect(plan(['Start date', '2028-04-01']).summary).toHaveLength(1)
  expect(plan(['Target date', '2028-03-06']).summary).toHaveLength(1)
})

test('AI rechecks the unchanged endpoint and iteration duration before any mutation', async () => {
  const {p, item, view, plan} = schedule()
  const options = [{id: 's1', name: 'Sprint 1', startDate: '2028-03-10', duration: 7}]
  p.fields.push({id: 'sprint', name: 'Sprint', type: 'ITERATION', options})
  view.fields.push('Sprint')
  view.end = 'Sprint'
  item.values.sprint = 's1'
  expect(() => plan(['Start date', '2028-03-17'])).toThrow('end date')
  const edit = plan(['Start date', '2028-03-16']).edit
  const send = spyOn(bridge, 'graphql').mockRejectedValue(new Error('Unexpected write'))
  options[0].duration = 4
  await expect(Promise.resolve(edit(p, true))).rejects.toThrow('changed')
  options[0].duration = 7
  delete item.values.sprint
  await expect(Promise.resolve(edit(p, true))).rejects.toThrow('changed')
  expect(send).not.toHaveBeenCalled()
})

test('AI checks new iterations against the other endpoint and rejects missing dates', async () => {
  const {p, item, view, plan} = schedule()
  const options = [
    {id: 's1', name: 'Next', startDate: '2028-03-20', duration: 7},
    {id: 's2', name: 'Unknown'},
  ]
  p.fields.push({id: 'sprint', name: 'Sprint', type: 'ITERATION', options})
  view.start = 'Sprint'
  expect(() => plan(['Sprint', 'Next'])).toThrow('end date')
  expect(() => plan(['Sprint', 'Unknown'])).toThrow('roadmap dates')
  const move = plan(['Sprint', 'Next'], ['Target date', '2028-03-20'])
  expect(move.summary[0].detail).toContain('Target date')
  await move.edit(p, false)
  expect(item.values).toMatchObject({sprint: 's1', target: '2028-03-20'})
})

test('AI follows roadmap mutation order even if the second write fails', async () => {
  const send = spyOn(bridge, 'graphql')
  for (const forward of [true, false]) {
    const {p, item, plan} = schedule()
    const {edit} = forward
      ? plan(['Start date', '2028-03-18'], ['Target date', '2028-03-24'])
      : plan(['Target date', '2028-03-05'], ['Start date', '2028-03-01'])
    send
      .mockClear()
      .mockResolvedValueOnce({updateProjectV2ItemFieldValue: {}})
      .mockRejectedValueOnce(Error('Offline'))
    await expect(Promise.resolve(edit(p, true))).rejects.toBeInstanceOf(PartialWriteError)
    expect(send.mock.calls).toHaveLength(2)
    expect(send.mock.calls[0][1]?.input).toMatchObject({fieldId: forward ? 'target' : 'start'})
    expect(item.values.start <= item.values.target).toBeTrue()
  }
})

test('AI refuses out-of-scope edits, duplicates, empty drafts and unsupported fields', () => {
  const {p, b, view, scope, changes} = example()
  const propose = (updates = changes.updates, drafts = changes.drafts) =>
    planChanges(p, view, scope, {updates, drafts})
  const [first] = changes.updates
  for (const row of [0, 1.5, 3, 103]) expect(() => propose([{...first, row}])).toThrow()
  for (const [field, value] of [
    ['Status', 'done'],
    ['Status', 'In Progress'],
    ['Estimate', ' '],
    ['Estimate', 'Infinity'],
    ['Start date', '2028-01-01'],
    ['Labels', 'bug'],
  ])
    expect(() => propose([{row: 1, field, value}])).toThrow()
  expect(() => propose([], [])).toThrow()
  expect(() => propose([first, {...first, value: 'Todo'}])).toThrow()
  expect(() => propose([], [{title: '  ', body: 'Body'}])).toThrow()
  expect(() => propose([], [...changes.drafts, ...changes.drafts])).toThrow()
  expect(() =>
    propose([], [{title: p.items.find((i) => i.kind === 'DraftIssue')!.title, body: ''}]),
  ).toThrow()
  const drafts = Array.from({length: 19}, (_, i) => ({title: String(i), body: ''}))
  expect(() => propose(changes.updates, drafts)).toThrow()
  expect(propose([first], drafts).summary).toHaveLength(20)
  b.values.status = 'unknown-id'
  expect(() => propose()).toThrow()
  b.values.status = 'active'
  const status = scope.fields.find((f) => f.name === 'Status')!
  status.issueFieldId = 'repository-field'
  expect(() => propose()).toThrow()
  delete status.issueFieldId
  b.archived = true
  expect(() => propose()).toThrow()
  b.archived = false
  b.kind = 'Redacted'
  expect(() => propose()).toThrow()
  p.canUpdate = false
  expect(() => propose([], changes.drafts)).toThrow()
})

test('AI preflights the last update and draft before the first write even after a refresh', async () => {
  const {p, view, scope, changes} = example()
  const plan = planChanges(p, view, scope, changes)
  const send = spyOn(bridge, 'graphql').mockRejectedValue(new Error('Unexpected write'))
  for (const change of [
    (q: typeof p) => (q.viewer.id = 'other'),
    (q: typeof p) => (q.id = 'other'),
    (q: typeof p) => (q.canUpdate = false),
    (q: typeof p) => (q.items[0].values.points = 17),
    (q: typeof p) => (q.items[0].archived = true),
    (q: typeof p) => (q.items[0].state = 'CLOSED'),
    (q: typeof p) => (q.fields.find((f) => f.name === 'Estimate')!.isIssueField = true),
    (q: typeof p) => (q.items.find((i) => i.kind === 'DraftIssue')!.title = changes.drafts[0].title),
  ]) {
    const next = structuredClone(p)
    change(next)
    await expect(Promise.resolve(plan.edit(next, true))).rejects.toThrow()
  }
  expect(send).not.toHaveBeenCalled()
})

test('refresh rejects a row outside the reviewed filter, a hidden field or a deleted view before any write', async () => {
  const {p, view, a, b} = example()
  p.views[0].filter = view.filter
  const scope = buildAIContext(p, view, [b, a], [])
  const {edit} = planChanges(p, view, scope, {
    updates: [1, 2].map((row) => ({row, field: 'Status', value: 'Done'})),
    drafts: [{title: 'New draft', body: ''}],
  })
  const send = spyOn(bridge, 'graphql').mockRejectedValue(Error('Unexpected write'))
  for (const change of [
    (q: typeof p) => (q.items[0].values.priority = 'low'),
    (q: typeof p) => {
      q.items[0].values.priority = 'low'
      q.views[0].filter = ''
    },
    (q: typeof p) => (q.views[0].fields = q.views[0].fields.filter((name) => name !== 'Status')),
    (q: typeof p) => q.views.shift(),
  ]) {
    const fresh = structuredClone(p)
    change(fresh)
    await expect(Promise.resolve(edit(fresh, true))).rejects.toThrow()
  }
  expect(send).not.toHaveBeenCalled()
})

test('revalidation uses the approved selection, unsaved view, active slice and expanded parent', async () => {
  const p = sample()
  const [base] = p.views
  base.fields = ['Title']
  base.filter = 'priority:Low'
  const view = {...base, fields: ['Title', 'Status'], filter: 'is:open', slice: 'Priority'}
  const child = p.items[20]
  const selected = [child.id]
  const expanded = new Set([child.parent!.id])
  // Without the selection this earlier item would exhaust the shared data budget.
  p.items[0].title = 'x'.repeat(24_000)
  const scope = buildAIContext(p, view, p.items, selected)
  const changes = {updates: [{row: 1, field: 'Status', value: 'Done'}], drafts: []}
  const {edit} = planChanges(p, view, scope, changes, {selected, expanded, slice: 'High'})
  selected.length = 0
  expanded.clear()
  const send = spyOn(bridge, 'graphql').mockResolvedValue({updateProjectV2ItemFieldValue: {}})
  const outside = structuredClone(p)
  outside.items[20].values.priority = 'low'
  await expect(Promise.resolve(edit(outside, true))).rejects.toThrow('changed')
  const folded = structuredClone(p)
  folded.items[20].parent!.id = p.items[1].contentId
  await expect(Promise.resolve(edit(folded, true))).rejects.toThrow('changed')
  expect(send).not.toHaveBeenCalled()
  const fresh = structuredClone(p)
  fresh.items.reverse()
  await edit(fresh, true)
  expect(send).toHaveBeenCalledTimes(1)
  expect(send.mock.calls[0][1]?.input).toMatchObject({itemId: child.id, fieldId: 'status'})
  expect(fresh.views[0]).toEqual(base)
})

test('hidden board columns and collapsed table or roadmap groups remove targets from the refreshed scope', async () => {
  const p = sample()
  p.items[0].values.start = '2027-01-01'
  p.items[0].values.target = '2027-01-02'
  const send = spyOn(bridge, 'graphql').mockRejectedValue(Error('Unexpected write'))
  for (const [view, group, field, value] of [
    [{...p.views[0], group: 'Status'}, 'Done', 'Priority', 'Low'],
    [{...p.views[1], hidden: ['Done']}, '', 'Priority', 'Low'],
    [{...p.views[3], group: 'Status'}, 'status/Done', 'Target date', '2027-01-03'],
  ] satisfies [View, string, string, string][]) {
    const scope = buildAIContext(p, view, [p.items[0]], [])
    const changes = {updates: [{row: 1, field, value}], drafts: []}
    const {edit} = planChanges(p, view, scope, changes, {collapsed: new Set([group])})
    const fresh = structuredClone(p)
    fresh.items[0].values.status = 'done'
    await expect(Promise.resolve(edit(fresh, true))).rejects.toThrow('changed')
  }
  expect(send).not.toHaveBeenCalled()
})

test('the entire approved batch passes preflight before its own edits can change the filter', async () => {
  const {p, view, a, b} = example()
  const scope = buildAIContext(p, view, [a, b], [])
  const {edit} = planChanges(p, view, scope, {
    updates: [
      {row: 1, field: 'Priority', value: 'Low'},
      {row: 1, field: 'Status', value: 'Done'},
      {row: 2, field: 'Estimate', value: '0'},
    ],
    drafts: [],
  })
  const send = spyOn(bridge, 'graphql').mockResolvedValue({updateProjectV2ItemFieldValue: {}})
  const fresh = structuredClone(p)
  fresh.items.reverse()
  await edit(fresh, true)
  expect(send.mock.calls.map(([, variables]) => variables?.input)).toEqual([
    {projectId: p.id, itemId: a.id, fieldId: 'priority', value: {singleSelectOptionId: 'low'}},
    {projectId: p.id, itemId: a.id, fieldId: 'status', value: {singleSelectOptionId: 'done'}},
    {projectId: p.id, itemId: b.id, fieldId: 'points', value: {number: 0}},
  ])
})

test('AI drafts use a single project API call without inheriting the view filter', async () => {
  const {p, view, scope, changes} = example()
  const send = spyOn(bridge, 'graphql').mockResolvedValue({
    addProjectV2DraftIssue: {projectItem: {id: 'created'}},
  })
  await planChanges(p, view, scope, {updates: [], drafts: changes.drafts}).edit(p, true)
  expect(send).toHaveBeenCalledTimes(1)
  expect(send.mock.calls[0][1]?.input).toEqual({projectId: p.id, ...changes.drafts[0]})
})

test('AI uses only project GraphQL mutations and reports a partial write without retrying', async () => {
  const {p, a, b, view, scope, changes} = example()
  Object.assign(changes.drafts[0], {repoId: 'not-a-draft', parentId: 'untrusted'})
  const send = spyOn(bridge, 'graphql')
    .mockResolvedValueOnce({updateProjectV2ItemFieldValue: {}})
    .mockResolvedValueOnce({updateProjectV2ItemFieldValue: {}})
    .mockRejectedValue(new Error('Offline'))
  const plan = planChanges(p, view, scope, changes)
  expect(send).not.toHaveBeenCalled()
  await expect(Promise.resolve(plan.edit(p, true))).rejects.toBeInstanceOf(PartialWriteError)
  expect(send.mock.calls.map(([, variables]) => variables?.input)).toEqual([
    {projectId: p.id, itemId: b.id, fieldId: 'status', value: {singleSelectOptionId: 'done'}},
    {projectId: p.id, itemId: a.id, fieldId: 'points', value: {number: 0}},
    {projectId: p.id, title: 'Prepare release notes', body: changes.drafts[0].body},
  ])
  expect(send.mock.calls[2][0]).toContain('AddProjectV2DraftIssue')
})
