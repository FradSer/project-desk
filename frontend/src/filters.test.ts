import {expect, setSystemTime, test} from 'bun:test'
import {
  displayValues,
  exportTSV,
  fieldQualifier,
  filterItems,
  groupItems,
  initialValues,
  sortItems,
} from './filters'
import type {Field, Item} from './model'

const fields: Field[] = [
  {
    id: 's',
    name: 'Status',
    type: 'SINGLE_SELECT',
    options: [
      {id: 't', name: 'Todo'},
      {id: 'w', name: 'In Progress'},
      {id: 'd', name: 'Done'},
    ],
  },
  {id: 'r', name: 'Notes', type: 'TEXT'},
  {id: 'n', name: 'Effort', type: 'NUMBER'},
  {id: 'date', name: 'Start date', type: 'DATE'},
  {
    id: 'a',
    name: 'Areas',
    type: 'MULTI_SELECT',
    options: [
      {id: 'x', name: 'UI'},
      {id: 'y', name: 'Engine'},
    ],
  },
  {
    id: 'i',
    name: 'Sprint',
    type: 'ITERATION',
    options: [
      {id: 'b', name: 'Spring', startDate: '2026-03-09', duration: 7},
      {id: 'a', name: 'Last sprint', startDate: '2026-03-02', duration: 7},
      {id: 'c', name: 'Next sprint', startDate: '2026-03-16', duration: 7},
    ],
  },
]

const todo: Item = {
  id: '1',
  contentId: 'C1',
  number: 17,
  kind: 'Issue',
  title: 'Document full-text search',
  url: 'https://github.com/example/app/issues/17',
  repo: {id: 'R', nameWithOwner: 'example/app', isPrivate: true},
  body: 'private body',
  archived: false,
  state: 'OPEN',
  createdAt: '2026-03-01T02:00:00Z',
  updatedAt: '2026-03-02T12:00:00Z',
  assignees: [],
  labels: [
    {id: '1', name: 'bug'},
    {id: '2', name: 'ui, ux'},
  ],
  linked: [],
  values: {s: 't', n: 0, i: 'a', date: '2026-03-02'},
}
const assigned: Item = {
  ...todo,
  id: '2',
  title: '识别星座',
  number: 18,
  author: 'alex',
  reviewers: ['alex'],
  assignees: [
    {id: 'A', login: 'alex'},
    {id: 'B', login: 'sam'},
  ],
  labels: [],
  issueType: {id: 'ft', name: 'Feature'},
  parent: {
    id: 'P',
    number: 4,
    state: 'OPEN',
    title: 'Parent',
    url: 'https://github.com/example/tools/issues/4',
  },
  values: {s: 'w', r: 'Fix rendering', n: 12.5, i: 'b', date: '2026-03-09', a: 'x,y'},
}
const other: Item = {
  ...todo,
  id: '3',
  createdAt: '2026-03-01T02:01:00Z',
  values: {s: 't', r: 'Audit', n: 3, i: 'c'},
}
const closed: Item = {...assigned, id: '4', state: 'CLOSED', stateReason: 'NOT_PLANNED'}
const pull: Item = {...todo, id: '5', kind: 'PullRequest', isDraft: true}
const draft: Item = {...todo, id: '6', kind: 'DraftIssue', state: 'DRAFT', values: {}}
const all = [todo, assigned, other, closed, pull, draft]
const find = (filter: string, items = [todo, assigned]) => filterItems(items, filter, fields, 'Alex')

test('issue filters preserve manual order when sorting by time or custom text', () => {
  const unassigned = find('is:issue no:assignee status:Todo', all)
  expect(sortItems(unassigned, [{field: 'Created', direction: 'DESC'}], fields)).toEqual([other, todo])
  expect(unassigned).toEqual([todo, other])
  const annotated = find('is:open is:issue has:notes', all)
  expect(sortItems(annotated, [{field: 'Notes', direction: 'ASC'}], fields)).toEqual([other, assigned])
  expect(find('is:pr is:draft', all)).toEqual([pull])
  expect(find('is:draft -is:pr', all)).toEqual([draft])
  expect(find('is:closed reason:"not planned"', all)).toEqual([closed])
})

test('project syntax supports negatives, comma OR, repeated AND, quotes, @me and cross-repository parents', () => {
  expect(find('repo:example/app -no:assignee assignee:@me assignee:sam reviewers:@me')).toEqual([assigned])
  expect(find('label:bug,other label:"ui, ux" -status:"In Progress"')).toEqual([todo])
  expect(find("type:feature status:'In Progress' parent-issue:example/tools#4")).toEqual([assigned])
  expect(find('areas:UI areas:engine')).toEqual([assigned])
  expect(find('no:effort')).toEqual([])
  expect(displayValues(assigned, 'Areas', fields)).toEqual(['UI', 'Engine'])
  expect(fieldQualifier('Start date')).toBe('start-date')
  expect(fieldQualifier('Assignees')).toBe('assignee')
})

test('free text looks for word prefixes in titles and project text fields only', () => {
  expect(find('Doc full search')).toEqual([todo])
  expect(find('cument')).toEqual([])
  expect(find('render')).toEqual([assigned])
  expect(find('星座')).toEqual([assigned])
  expect(find('#18')).toEqual([assigned])
  expect(find('private')).toEqual([])
  expect(find('title:Document')).toEqual([])
  expect(find('title:"Document full-text search" label:*ug')).toEqual([todo])
  expect(find('title:*full*')).toEqual([todo])
  expect(find('[')).toEqual([])
})

test('Display, grouping and sorting resolve exact project fields without changing filter aliases', () => {
  const columns: Field[] = [
    ...fields,
    {id: 'team', name: 'Author', type: 'SINGLE_SELECT', options: [{id: 'eng', name: 'Engineering'}]},
    {id: 'tags', name: 'Label', type: 'MULTI_SELECT', options: [{id: 'app', name: 'Mobile'}]},
    {id: 'begin', name: 'Start-date', type: 'DATE'},
  ]
  const item = {...assigned, values: {...assigned.values, team: 'eng', tags: 'app', begin: '2026-02-01'}}
  expect(displayValues(item, 'Author', columns)).toEqual(['Engineering'])
  expect(displayValues(item, 'Label', columns)).toEqual(['Mobile'])
  expect(displayValues(item, 'Start-date', columns)).toEqual(['2026-02-01'])
  expect(displayValues(item, 'Start date', columns)).toEqual(['2026-03-09'])
  expect(displayValues(todo, 'Label', columns)).toEqual([])
  expect(groupItems([item, todo], 'Author', columns)).toEqual([
    {name: 'Engineering', items: [item]},
    {name: '', items: [todo]},
  ])
  expect(sortItems([todo, item], [{field: 'Start-date', direction: 'ASC'}], columns)).toEqual([item, todo])
  expect(filterItems([todo, item], 'author:@me no:label', columns, 'alex')).toEqual([item])
  expect(filterItems([todo, item], 'label:bug', columns, 'alex')).toEqual([todo])
})

test('relative dates and iterations respect the local day, inclusive ranges and chronological order', () => {
  setSystemTime(new Date(2026, 2, 9, 0, 15))
  try {
    expect(find('effort:*..0 "start date":@today-1w')).toEqual([todo])
    expect(find('effort:>10 start-date:>=@today start-date:2026-03-09..*')).toEqual([assigned])
    expect(find('start-date:2026-02-30')).toEqual([])
    expect(find('sprint:@previous')).toEqual([todo])
    expect(find('sprint:@current..@current+1', [todo, assigned, other])).toEqual([assigned, other])
    expect(find('sprint:<"Next sprint" sprint:>="Last sprint"')).toEqual([todo, assigned])
    expect(find('sprint:@next', [todo, assigned, other])).toEqual([other])
    expect(find('sprint:"Last sprint..Spring"')).toEqual([todo, assigned])
    expect(
      initialValues('status:"In Progress" sprint:@current effort:0 start-date:@today+1', fields).map(
        (v) => v.value,
      ),
    ).toEqual(['w', 'b', 0, '2026-03-10'])
  } finally {
    setSystemTime()
  }
})

test('new items inherit exact filters only', () => {
  expect(initialValues('is:issue is:open status:Todo no:assignee', fields)).toEqual([
    {field: fields[0], value: 't'},
  ])
  expect(initialValues('status:Todo,Done effort:>=8 -sprint:Spring notes:*test*', fields)).toEqual([])
  expect(initialValues('status:Todo status:Done start-date:2026-02-31', fields)).toEqual([])
  const inaccessible = {...fields[2], isIssueField: true}
  expect(initialValues('effort:3', [inaccessible])).toEqual([])
  const issueField = {...inaccessible, issueFieldId: 'IF_1'}
  expect(initialValues('effort:3', [issueField])).toEqual([{field: issueField, value: 3}])
})

test('groups preserve option order, support empty columns and multiple assignees', () => {
  const groups = groupItems([assigned, draft, todo], 'Status', fields, true)
  expect(groups.map((g) => [g.name, g.items.map((i) => i.id)])).toEqual([
    ['Todo', ['1']],
    ['In Progress', ['2']],
    ['Done', []],
    ['', ['6']],
  ])
  expect(groupItems([assigned], 'Assignees', fields).map((g) => g.name)).toEqual(['alex', 'sam'])
  expect(
    sortItems(
      [assigned, todo, other, draft],
      [
        {field: 'Status', direction: 'ASC'},
        {field: 'Effort', direction: 'DESC'},
      ],
      fields,
    ),
  ).toEqual([other, todo, assigned, draft])
  expect(sortItems([todo, draft, other, assigned], [{field: 'Effort', direction: 'DESC'}], fields)).toEqual([
    assigned,
    other,
    todo,
    draft,
  ])
})

test('TSV keeps URL and field names while isolating formula text and row separators', () => {
  const unsafe = {...assigned, title: '=SUM(1,2)\nNext\tcell', values: {...assigned.values, n: -4}}
  expect(exportTSV([unsafe], ['Title', 'Status', 'Effort', 'Assignees'], fields)).toBe(
    "Title\tURL\tStatus\tEffort\tAssignees\n'=SUM(1,2) Next cell\thttps://github.com/example/app/issues/17\tIn Progress\t-4\talex, sam\n",
  )
})

test('The automatic TSV URL column never reads a hidden custom field named URL', () => {
  const item = {...todo, values: {...todo.values, link: 'hidden value'}}
  const columns = [...fields, {id: 'link', name: 'URL', type: 'TEXT'}]
  expect(exportTSV([item], ['Title'], columns)).toBe(`Title\tURL\n${item.title}\t${item.url}\n`)
})
