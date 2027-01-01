import {expect, test} from 'bun:test'
import {sample} from './demo'
import {createProjectReader} from './projectReader'
import {toLink} from './project'

test('project search uses all accessible rows, even when the table is empty, filtered or grouped', () => {
  const p = sample()
  const [a, b, c, hidden] = p.items
  hidden.kind = 'Redacted'
  p.items.push(a)
  const reader = createProjectReader(p, p.views[0], [c, b, c], [c.id, b.id, c.id])
  expect(reader.items).toHaveLength(22)
  expect(reader.overview({section: 'project'})).toMatchObject({total: 22, visible: 2})
  expect(reader.search({query: 'second device'}).items[0]).toMatchObject({row: 1, number: 102})
  expect(reader.search({query: '', view: 'current'}).items.map((i) => i.row)).toEqual([3, 2])
  expect(reader.search({query: 'row:3', view: 'current'}).items[0]).toMatchObject({row: 3, tableRows: [1, 3]})
  expect(reader.search({query: 'row:99', view: 'current'}).items).toEqual([])
  expect(() => reader.search({query: 'row:3'})).toThrow('current')
  expect(reader.search({query: '#105'}).total).toBe(0)
  expect(reader.search({query: '#125'}).total).toBe(0)
  expect(
    reader
      .search({query: '', view: 'Unassigned'})
      .items.map((i) => i.assignees)
      .every((a) => !a.length),
  ).toBe(true)
  expect(createProjectReader(p, p.views[0], []).search({query: '#102'}).total).toBe(1)
})

test('exact references disambiguate repositories without matching a title containing the same number', () => {
  const p = sample()
  p.items[1].title = 'Follow up on #102'
  p.items[2].number = 102
  const reader = createProjectReader(p, p.views[0], [])
  expect(reader.search({query: '#102'}).items.map((i) => i.row)).toEqual([1, 3])
  expect(reader.search({query: 'orbitlab/ORBIT-WEB#102'}).items.map((i) => i.row)).toEqual([3])
  expect(reader.search({query: 'another/org#102'}).total).toBe(0)
  expect(() => reader.detail({row: 0})).toThrow()
  expect(() => reader.detail({row: 1.5})).toThrow()
  expect(() => reader.detail({row: 24})).toThrow()
})

test('saved views use their own filters, sort and board visibility and never guess a view', () => {
  const p = sample()
  p.views[1].hidden = ['Todo']
  const reader = createProjectReader(p, p.views[0], [p.items[0]])
  expect(reader.search({query: '', view: 'board'}).total).toBe(11)
  expect(reader.search({query: 'status:"In Progress"', view: 'Board'}).total).toBe(7)
  expect(reader.search({query: 'assignee:@me priority:high is:open'}).total).toBe(1)
  expect(reader.search({query: 'assignee:@me', view: 'Unassigned'}).total).toBe(0)
  expect(reader.search({query: 'is:pr is:merged'}).items[0]).toMatchObject({number: 105})
  expect(reader.search({query: 'last-updated:2days'}).total).toBeGreaterThan(0)
  p.views[0].filter = '-unknown:yes'
  expect(() => reader.search({query: '', view: 'Overview'})).toThrow('unsupported filter')
  expect(() => reader.search({query: '', view: 'over'})).toThrow()
  p.views.push({...p.views[0], name: 'BOARD'})
  expect(() => reader.search({query: '', view: 'Board'})).toThrow()
})

test('detail resolves same-project relationships by content ID, including reverse PRs and children', () => {
  const p = sample()
  const outside = {...toLink(p.items[0]), id: 'elsewhere', title: 'Outside project'}
  p.items[4].linked.push(outside)
  p.items[21].archived = true
  p.items[22].kind = 'Redacted'
  const reader = createProjectReader(p, p.views[1], [])
  expect(reader.detail({row: 8}).relationships).toMatchObject([{relation: 'child', row: 21, number: 122}])
  expect(reader.detail({row: 21}).relationships).toMatchObject([{relation: 'parent', row: 8, number: 109}])
  expect(reader.detail({row: 5}).relationships).toMatchObject([{relation: 'linked pull request', row: 16}])
  expect(reader.detail({row: 5}).otherRelationshipsOutsideProject).toBeTrue()
  expect(JSON.stringify(reader.detail({row: 5}))).not.toContain(outside.title)
  expect(reader.detail({row: 16}).relationships).toMatchObject([{relation: 'linked issue', row: 5}])
  expect(reader.search({query: 'has:parent-issue'}).total).toBe(1)
  p.items[7].archived = true
  const changed = createProjectReader(p, p.views[1], [])
  expect(changed.search({query: 'has:parent-issue'}).total).toBe(0)
})

test('detail pages include relationships after a long list of custom fields', () => {
  const p = sample()
  for (let i = 0; i < 30; i++) {
    const id = 'metric-' + i
    p.fields.push({id, name: 'Metric ' + i, type: 'NUMBER'})
    p.items[4].values[id] = i
  }
  const reader = createProjectReader(p, p.views[0], [])
  const page = reader.detail({row: 5})
  expect(page.nextOffset).toBeDefined()
  const fields = [...page.fields]
  const links = [...page.relationships]
  let offset = page.nextOffset
  while (offset !== undefined) {
    const next = reader.detail({row: 5, offset})
    fields.push(...next.fields)
    links.push(...next.relationships)
    expect(next.nextOffset === undefined || next.nextOffset > offset).toBeTrue()
    offset = next.nextOffset
  }
  expect(fields.filter((f) => f.field.startsWith('Metric '))).toHaveLength(30)
  expect(links).toMatchObject([{row: 16, relation: 'linked pull request'}])
})

test('only structured field names and values, date ranges and account metadata leave the reader', () => {
  const p = sample()
  const a = p.items[0]
  const secret = 'PRIVATE_MARKER'
  p.id = a.id = a.contentId = secret
  p.readme = a.body = a.url = secret
  a.values.notes = a.values.status = a.values.start = a.values.points = secret
  p.fields.push({id: 'url', name: 'Access URL', type: 'URL'})
  a.values.url = secret
  p.fields.push({
    id: 'sprint',
    name: 'Sprint',
    type: 'ITERATION',
    options: [{id: secret, name: 'Winter', startDate: '2027-01-01', duration: 14, description: secret}],
  })
  a.values.sprint = secret
  p.statusUpdates.push({id: secret, status: 'ON_TRACK', createdAt: p.updatedAt, body: secret})
  const reader = createProjectReader(p, p.views[0], [])
  const results = [
    reader.search({query: '#102'}),
    reader.detail({row: 1}),
    ...['project', 'fields', 'views', 'options', 'updates'].map((section) => reader.overview({section})),
    ...['status', 'estimate', 'start-date', 'sprint'].map((groupBy) => reader.stats({groupBy, query: ''})),
  ]
  expect(JSON.stringify(results)).not.toContain(secret)
  expect(reader.search({query: secret}).total).toBe(0)
  expect(reader.search({query: 'sprint:Winter'}).total).toBe(1)
  expect(reader.detail({row: 1}).fields).toContainEqual({field: 'Sprint', value: 'Winter'})
  expect(reader.overview({section: 'options'})).toMatchObject({
    items: expect.arrayContaining([{field: 'Sprint', name: 'Winter', startDate: '2027-01-01', duration: 14}]),
  })
  expect(reader.overview({section: 'fields'})).toMatchObject({
    items: expect.arrayContaining([expect.objectContaining({name: 'Sprint', editable: true})]),
  })
  p.canUpdate = false
  expect(reader.overview({section: 'fields'})).toMatchObject({
    items: expect.arrayContaining([expect.objectContaining({name: 'Sprint', editable: false})]),
  })
})

test('unknown and sensitive filter and group names never silently widen a query', () => {
  const p = sample()
  const reader = createProjectReader(p, p.views[0], [])
  for (const query of [
    'is:done',
    'no:unknown',
    '-unknown:abc',
    'notes:Confirm',
    'url:*',
    'has:notes',
    'status:',
    'a'.repeat(513),
  ])
    expect(() => reader.search({query})).toThrow()
  for (const groupBy of ['Notes', 'url', 'unknown', 'parent issue', '__proto__'])
    expect(() => reader.stats({query: '', groupBy})).toThrow()
  for (const offset of [-1, 0.5, Infinity]) expect(() => reader.search({query: '', offset})).toThrow()
  expect(() => reader.overview({section: 'unknown'})).toThrow()
})

test('whole-project groups count each matching item once per owner, including missing owners', () => {
  const p = sample()
  const [a, b, c] = p.items
  a.assignees.push(a.assignees[0], b.assignees[0])
  const reader = createProjectReader(p, p.views[0], [a, b, c, a])
  expect(reader.stats({view: 'current', query: '', groupBy: 'Assignees'})).toMatchObject({
    total: 3,
    groups: [
      {name: 'alex', count: 1},
      {name: 'mina', count: 2},
      {name: '', count: 1},
    ],
  })
  expect(reader.stats({query: 'no:assignee', groupBy: 'Status'}).total).toBeGreaterThan(1)
  expect(reader.stats({query: 'is:pr', groupBy: 'kind'}).groups).toEqual([{name: 'PullRequest', count: 2}])
})

test('pagination of fields and views covers late options and uses structured fields only', () => {
  const p = sample()
  const field = {
    id: 'step',
    name: 'Step',
    type: 'SINGLE_SELECT',
    options: Array.from({length: 50}, (_, i) => ({
      id: 'option-' + i,
      name: 'Step ' + i,
    })),
  }
  p.fields.unshift(field)
  p.views.push(...Array.from({length: 27}, (_, i) => ({...p.views[0], name: 'Team ' + i})))
  const reader = createProjectReader(p, p.views[1], [])
  expect(reader.overview({section: 'options', offset: 49})).toMatchObject({
    items: expect.arrayContaining([expect.objectContaining({field: 'Step', name: 'Step 49'})]),
  })
  expect(reader.overview({section: 'views'})).toMatchObject({nextOffset: 20, total: 31})
  expect(reader.overview({section: 'views', offset: 20})).toMatchObject({nextOffset: undefined, total: 31})
  expect(JSON.stringify(reader.overview({section: 'fields'}))).not.toContain('Notes')
})

test('pages stay bounded and cover deep results and long escaped metadata without silent truncation', () => {
  const p = sample()
  const long = '"'.repeat(6000)
  p.items = Array.from({length: 205}, (_, i) => ({
    ...p.items[0],
    id: String(i),
    contentId: String(i),
    number: i + 1,
    title: long,
    assignees: Array.from({length: 50}, (_, a) => ({login: long + a, id: 'actor'})),
    values: {points: i, status: 'todo'},
  }))
  const reader = createProjectReader(p, p.views[0], [])
  const seen: number[] = []
  let offset: number | undefined = 0
  do {
    const result = reader.search({query: '', offset})
    expect(result.total).toBe(205)
    expect(JSON.stringify(result).length).toBeLessThan(5000)
    expect(result.nextOffset === undefined || result.nextOffset > offset).toBe(true)
    seen.push(...result.items.map((item) => item.row))
    offset = result.nextOffset
  } while (offset !== undefined)
  expect(seen).toEqual(p.items.map((_, index) => index + 1))
  expect(reader.search({query: '#205'}).items[0].row).toBe(205)
  expect(reader.stats({query: '', groupBy: 'Estimate', offset: 200})).toMatchObject({
    total: 205,
    groupCount: 205,
    groups: expect.arrayContaining([{name: '204', count: 1}]),
  })
  expect(JSON.stringify(reader.detail({row: 205})).length).toBeLessThan(5000)
})
