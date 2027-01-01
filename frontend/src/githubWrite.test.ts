import {afterEach, beforeEach, expect, mock, spyOn, test} from 'bun:test'
import * as bridge from './bridge'
import * as api from './githubWrite'
import type {Field, Item, View} from './model'

const status: Field = {
  id: 'status',
  name: 'Status',
  type: 'SINGLE_SELECT',
  options: [
    {id: 'todo', name: 'Todo', color: 'GREEN', description: 'Not started'},
    {id: 'done', name: 'Done', color: 'PURPLE'},
  ],
}
const issue: Item = {
  id: 'row',
  contentId: 'issue',
  kind: 'Issue',
  title: 'Title',
  body: '',
  state: 'OPEN',
  archived: false,
  createdAt: '',
  updatedAt: '',
  assignees: [{id: 'U', login: 'user'}],
  labels: [{id: 'L', name: 'bug'}],
  linked: [],
  values: {},
}
const view: View = {
  id: 'view',
  name: 'Inbox',
  layout: 'TABLE_LAYOUT',
  number: 3,
  filter: 'is:open no:assignee',
  sort: [{field: 'Created', direction: 'DESC'}],
  fields: ['Title', 'Status'],
}
const fields = [status, {id: 'title', type: 'TITLE', name: 'Title'}]
const calls: [string, unknown][] = []
const replies: unknown[] = []

beforeEach(() => {
  calls.length = replies.length = 0
  spyOn(bridge, 'graphql').mockImplementation(async <T>(query: string, variables?: Record<string, unknown>) => {
    const operation = query.match(/\b(?:mutation|query)\s+(\w+)/)?.[1]
    if (!operation) throw new Error('Missing operation name')
    const name = operation.charAt(0).toLowerCase() + operation.slice(1)
    calls.push([name, JSON.parse(JSON.stringify(variables?.input ?? variables))])
    const next = replies.shift() ?? {clientMutationId: null}
    if (next instanceof Error) throw next
    return (query.startsWith('mutation') ? {[name]: next} : next) as T
  })
})
afterEach(() => mock.restore())

test('new sub-issue, membership and field updates use distinct requests and IDs', async () => {
  replies.push(
    {issue: {id: 'I', url: 'https://github.com/acme/example/issues/3'}},
    {item: {id: 'R', content: {kind: 'Issue', contentId: 'I'}}},
  )
  const priority = {...status, name: 'Priority', id: 'wrapper', issueFieldId: 'priority'}
  const id = await api.addItem('P', {title: 'Child', repoId: 'repo', parentId: 'parent'}, [
    {field: status, value: 'todo'},
    {field: priority, value: 'high'},
  ])
  expect(id).toBe('R')
  expect(calls).toEqual([
    ['createIssue', {title: 'Child', repositoryId: 'repo', parentIssueId: 'parent'}],
    ['addProjectV2ItemById', {contentId: 'I', projectId: 'P'}],
    [
      'updateProjectV2ItemFieldValue',
      {projectId: 'P', itemId: 'R', fieldId: 'status', value: {singleSelectOptionId: 'todo'}},
    ],
    ['setIssueFieldValue', {issueId: 'I', issueFields: [{fieldId: 'priority', singleSelectOptionId: 'high'}]}],
  ])
})

test('partial failures identify the successful write and never retry or remove it', async () => {
  replies.push({projectItem: {id: 'draft'}}, new Error('Permission denied'))
  const failed = api.addItem('P', {title: 'Card'}, [{field: status, value: 'todo'}])
  await expect(failed).rejects.toMatchObject({
    itemId: 'draft',
    message: expect.stringContaining('Permission denied'),
  })
  replies.push({issue: {id: 'I', url: 'https://github.com/test/repo/issues/7'}}, new Error('Unavailable'))
  await expect(api.addItem('P', {repoId: 'r', title: 'Issue'})).rejects.toThrow('issues/7')
  expect(calls.map(([name]) => name)).toEqual([
    'addProjectV2DraftIssue',
    'updateProjectV2ItemFieldValue',
    'createIssue',
    'addProjectV2ItemById',
  ])
})

test('a new membership does not authorize repository-owned fields', async () => {
  const priority = {...status, issueFieldId: 'IF'}
  for (const kind of ['Issue', 'PullRequest']) {
    replies.push({item: {id: 'R', content: {kind, contentId: 'I', canSetFields: false}}})
    await expect(api.addItem('P', {contentId: 'I'}, [{field: priority, value: 'todo'}])).rejects.toMatchObject({
      itemId: 'R',
    })
  }
  expect(calls.map(([name]) => name)).toEqual(['addProjectV2ItemById', 'addProjectV2ItemById'])
})

test('nullable creation results cannot trigger follow-up writes or report success', async () => {
  replies.push(
    {issue: null},
    {projectItem: null},
    {projectV2View: null},
    {owner: {id: 'owner'}},
    {projectV2: null},
    {projectV2Field: null},
    {projectV2Field: null},
  )
  await expect(api.addItem('P', {repoId: 'r', title: 'Issue'})).rejects.toBeInstanceOf(api.PartialWriteError)
  await expect(api.addItem('P', {title: 'Draft'})).rejects.toThrow('item ID')
  await expect(api.createView('P', view, fields)).rejects.toThrow('view ID')
  await expect(api.newProject('org', false, 'Copy', 'P', true)).rejects.toThrow('project ID')
  await expect(api.newField('P', {name: 'Note', type: 'TEXT'})).rejects.toThrow('field ID')
  await expect(api.addIssueField('P', 'IF')).rejects.toThrow('field ID')
  expect(calls).toHaveLength(7)
})

test('project field values keep zero, use option IDs and clear explicitly', async () => {
  const ids = {projectId: 'P', itemId: 'R', fieldId: 'status'}
  const update = (value: unknown): [string, unknown] => ['updateProjectV2ItemFieldValue', {...ids, value}]
  for (const [type, value] of [
    ['TEXT', 'Check scope'],
    ['NUMBER', 0],
    ['DATE', '2028-02-29'],
    ['ITERATION', 'it'],
    ['MULTI_SELECT', 'one,two'],
    ['SINGLE_SELECT', null],
  ] as const)
    await api.setValue('P', 'R', {...status, type}, value)
  expect(calls).toEqual([
    update({text: 'Check scope'}),
    update({number: 0}),
    update({date: '2028-02-29'}),
    update({iterationId: 'it'}),
    update({multiSelectOptionIds: ['one', 'two']}),
    ['clearProjectV2ItemFieldValue', ids],
  ])
})

test('invalid values and unsupported targets are rejected before any mutation', async () => {
  for (const [type, value] of [
    ['NUMBER', NaN],
    ['DATE', '2027-02-29'],
    ['LABELS', null],
    ['ASSIGNEES', 'user'],
  ] as const) {
    await expect(api.setValue('P', 'R', {...status, type}, value)).rejects.toThrow()
  }
  await expect(
    api.addItem('P', {title: 'draft'}, [{field: {...status, issueFieldId: 'IF'}, value: 'a'}]),
  ).rejects.toThrow()
  await expect(api.setValue('P', 'R', {...status, isIssueField: true}, 'todo', issue)).rejects.toThrow()
  await expect(api.editItem({...issue, kind: 'PullRequest'}, {issueTypeId: 'T'})).rejects.toThrow()
  await expect(api.comment({...issue, kind: 'DraftIssue'}, 'hello')).rejects.toThrow()
  expect(calls).toHaveLength(0)
})

test('explicit repository denials block only affected edits before the first write', async () => {
  const limited = {
    ...issue,
    permissions: {
      assign: false,
      label: false,
      close: false,
      reopen: false,
      fields: false,
      type: false,
      update: false,
      milestone: false,
      metadata: false,
    },
  }
  for (const patch of [
    {title: 'Edit'},
    {body: ''},
    {state: 'OPEN'},
    {state: 'CLOSED'},
    {assigneeIds: []},
    {labelIds: []},
    {milestoneId: null},
    {issueTypeId: null},
  ]) {
    await expect(api.editItem(limited, patch)).rejects.toThrow('permission')
  }
  await expect(api.editItem({...limited, kind: 'PullRequest'}, {labelIds: ['L2']})).rejects.toThrow('permission')
  await expect(api.setValue('P', 'R', {...status, issueFieldId: 'IF'}, null, limited)).rejects.toThrow(
    'permission',
  )
  await expect(api.addSubIssue(limited, 'child')).rejects.toThrow('permission')
  expect(calls).toHaveLength(0)
  await api.setValue('P', 'R', status, 'todo', limited)
  await api.editItem({...limited, permissions: {...limited.permissions, label: true}}, {labelIds: []})
  expect(calls.map(([name]) => name)).toEqual(['updateProjectV2ItemFieldValue', 'removeLabelsFromLabelable'])
})

test('issue fields use the organization ID for values and deletion', async () => {
  const f = {...status, type: 'NUMBER', issueFieldId: 'IF'}
  replies.push({}, {}, {}, {success: true})
  await api.setValue('P', 'R', f, 0, issue)
  await api.setValue('P', 'R', {...f, type: 'DATE'}, '2027-07-01', issue)
  await api.setValue('P', 'R', {...f, type: 'TEXT'}, 'Orbit', issue)
  await api.setValue('P', 'R', f, null, issue)
  expect(calls).toEqual([
    ['setIssueFieldValue', {issueId: 'issue', issueFields: [{fieldId: 'IF', numberValue: 0}]}],
    ['setIssueFieldValue', {issueId: 'issue', issueFields: [{fieldId: 'IF', dateValue: '2027-07-01'}]}],
    ['setIssueFieldValue', {issueId: 'issue', issueFields: [{fieldId: 'IF', textValue: 'Orbit'}]}],
    ['deleteIssueFieldValue', {issueId: 'issue', fieldId: 'IF'}],
  ])
})

test('picker changes preserve collaborators’ additions and removals after a refresh', async () => {
  // The picker started with L and old. A collaborator removed old and added B.
  const current = {...issue, labels: [...issue.labels, {id: 'B', name: 'external'}]}
  const selected = api.mergeSelection(['L', 'B'], ['L', 'old'], ['old', 'A', 'C'])
  expect(selected).toEqual(['B', 'A', 'C'])
  await api.editItem(current, {labelIds: selected})
  await api.editItem({...issue, kind: 'PullRequest', contentId: 'pr'}, {assigneeIds: ['A', 'B']})
  await api.editItem(issue, {assigneeIds: ['U']})
  expect(calls).toEqual([
    ['addLabelsToLabelable', {labelableId: 'issue', labelIds: ['A', 'C']}],
    ['removeLabelsFromLabelable', {labelableId: 'issue', labelIds: ['L']}],
    ['addAssigneesToAssignable', {assignableId: 'pr', assigneeIds: ['A', 'B']}],
    ['removeAssigneesFromAssignable', {assignableId: 'pr', assigneeIds: ['U']}],
  ])
})

test('failed addition keeps previous assignments and failed removal reports partial success', async () => {
  replies.push(new Error('Denied'), {}, new Error('Denied'))
  await expect(api.editItem(issue, {assigneeIds: ['A']})).rejects.toThrow('Denied')
  expect(calls).toHaveLength(1)
  await expect(api.editItem(issue, {labelIds: ['A']})).rejects.toBeInstanceOf(api.PartialWriteError)
  expect(calls.map(([name]) => name)).toEqual([
    'addAssigneesToAssignable',
    'addLabelsToLabelable',
    'removeLabelsFromLabelable',
  ])
})

test('draft assignee replacement merges remote changes and refuses incomplete lists', async () => {
  const draft = {...issue, kind: 'DraftIssue', contentId: 'D'} as const
  const assignees = {totalCount: 2, nodes: [{id: 'U'}, {id: 'B'}]}
  replies.push({node: {assignees}}, {}, {node: {assignees: {...assignees, nodes: [{id: 'U'}, null]}}})
  await api.editItem(draft, {assigneeIds: ['A']})
  await expect(api.editItem(draft, {assigneeIds: []})).rejects.toThrow('Refresh')
  expect(calls).toEqual([
    ['draftAssignees', {id: 'D'}],
    ['updateProjectV2DraftIssue', {draftIssueId: 'D', assigneeIds: ['B', 'A']}],
    ['draftAssignees', {id: 'D'}],
  ])
})

test('change issue and PR metadata on the owning objects and convert drafts by project item ID', async () => {
  const draft = {...issue, kind: 'DraftIssue', contentId: 'D'} as const
  await api.editItem(issue, {assigneeIds: ['U', 'new']})
  await api.editItem(issue, {labelIds: []})
  await api.editItem(issue, {issueTypeId: 'T', milestoneId: null})
  await api.editItem({...issue, kind: 'PullRequest', contentId: 'pr'}, {state: 'CLOSED'})
  await api.editItem(draft, {title: 'Renamed'})
  await api.convertDraft(draft, 'repo')
  expect(calls).toEqual([
    ['addAssigneesToAssignable', {assignableId: 'issue', assigneeIds: ['new']}],
    ['removeLabelsFromLabelable', {labelableId: 'issue', labelIds: ['L']}],
    ['updateIssue', {id: 'issue', issueTypeId: 'T', milestoneId: null}],
    ['updatePullRequest', {pullRequestId: 'pr', state: 'CLOSED'}],
    ['updateProjectV2DraftIssue', {draftIssueId: 'D', title: 'Renamed'}],
    ['convertProjectV2DraftIssueItemToIssue', {itemId: 'row', repositoryId: 'repo'}],
  ])
})

test('creating a filtered view preserves column order and omits unsupported sort settings', async () => {
  replies.push({projectV2View: {id: 'V', number: 9}})
  expect(await api.createView('P', view, fields)).toEqual({id: 'V', number: 9})
  expect(calls).toEqual([
    [
      'createProjectV2View',
      {
        projectId: 'P',
        name: 'Inbox',
        layout: 'TABLE_LAYOUT',
        configuration: {visibleFieldIds: ['title', 'status']},
      },
    ],
    ['updateProjectV2View', {viewId: 'V', filter: view.filter}],
  ])
})

test('local columns and metadata changes do not replace the view configuration', async () => {
  const available = [...fields, {id: 'virtual-type', name: 'Type', type: 'ISSUE_TYPE'}]
  const withType = {...view, fields: [...view.fields, 'Type']}
  await api.updateView(withType, available, view)
  await api.updateView({...withType, name: 'Work', filter: ''}, available, view)
  await api.updateView({...withType, fields: ['Title', 'Type']}, available, withType)
  expect(calls).toEqual([
    ['updateProjectV2View', {viewId: 'view', name: 'Work', filter: ''}],
    ['updateProjectV2View', {viewId: 'view', configuration: {visibleFieldIds: ['title']}}],
  ])
})

test('preserve option identities and reject concurrent edits on full-list replacements', async () => {
  const updated = {...status, options: [...status.options!, {id: '', name: 'Paused'}]}
  replies.push({node: status}, {}, {node: updated})
  await api.updateField(updated, status)
  expect(calls[1]).toEqual([
    'updateProjectV2Field',
    {
      fieldId: 'status',
      name: 'Status',
      singleSelectOptions: [
        status.options![0],
        {...status.options![1], description: ''},
        {name: 'Paused', color: 'GRAY', description: ''},
      ],
    },
  ])
  await expect(api.updateField(updated, status)).rejects.toThrow('Refresh')
  expect(calls).toHaveLength(3)
})

test('selection fields can start empty and iteration updates preserve the default duration', async () => {
  const empty = {...status, options: []}
  const short = {id: 'old', name: 'Launch', startDate: '2026-11-02', duration: 3}
  const week = {id: 'current', name: 'Team', startDate: '2026-11-09', duration: 7}
  const sprint = {id: 's', name: 'Sprint', type: 'ITERATION'}
  replies.push(
    {node: empty},
    {},
    {
      node: {
        ...sprint,
        configuration: {
          duration: 7,
          completedIterations: [short],
          iterations: [week],
        },
      },
    },
  )
  await api.updateField(status, empty)
  await api.updateField(
    {...sprint, options: [short, {...week, name: 'Team A'}]},
    {...sprint, options: [week, short]},
  )
  expect(calls[1][0]).toBe('updateProjectV2Field')
  expect(calls[3][1]).toMatchObject({iterationConfiguration: {duration: 7, startDate: short.startDate}})
})

test('template toggles and project deletion pass the project node ID', async () => {
  await api.setTemplate('P', true)
  await api.setTemplate('P', false)
  await api.deleteProject('P')
  expect(calls).toEqual([
    ['markProjectV2AsTemplate', {projectId: 'P'}],
    ['unmarkProjectV2AsTemplate', {projectId: 'P'}],
    ['deleteProjectV2', {projectId: 'P'}],
  ])
})

test('copy and template operations use the new project ID only', async () => {
  replies.push({owner: {id: 'owner'}}, {projectV2: {id: 'copy', number: 9}})
  expect(await api.newProject('acme', false, 'Copy', 'original', true)).toEqual({
    owner: 'acme',
    user: false,
    number: 9,
  })
  expect(calls).toEqual([
    ['projectOwner', {login: 'acme'}],
    ['copyProjectV2', {ownerId: 'owner', projectId: 'original', title: 'Copy'}],
    ['markProjectV2AsTemplate', {projectId: 'copy'}],
  ])
})

test('a failed follow-up identifies the created view or project and keeps the cause', async () => {
  const rejected = new Error('Denied')
  const url = 'https://github.com/orgs/acme/projects/9'
  replies.push(
    {projectV2View: {id: 'V', number: 1}},
    rejected,
    {owner: {id: 'org'}},
    {projectV2: {id: 'P', number: 9, url}},
    rejected,
  )
  await expect(api.createView('P', view, fields)).rejects.toMatchObject({
    cause: rejected,
    message: expect.stringContaining(view.name),
  })
  await expect(api.newProject('acme', false, 'Demo', undefined, true)).rejects.toMatchObject({
    cause: rejected,
    message: expect.stringContaining(url),
  })
  expect(calls.map(([name]) => name)).toEqual([
    'createProjectV2View',
    'updateProjectV2View',
    'projectOwner',
    'createProjectV2',
    'markProjectV2AsTemplate',
  ])
})

test('failed edits without a successful first write keep the original error', async () => {
  const rejected = new Error('Denied')
  replies.push(rejected, rejected)
  await expect(api.addItem('P', {contentId: 'existing'})).rejects.toBe(rejected)
  await expect(api.editItem(issue, {assigneeIds: []})).rejects.toBe(rejected)
  expect(calls.map(([name]) => name)).toEqual(['addProjectV2ItemById', 'removeAssigneesFromAssignable'])
})

test('issue fields use organization options, iterations keep server-generated IDs', async () => {
  const option = {id: 'orgOption', name: 'High'}
  const iteration = {name: 'Week 1', startDate: '2027-03-01', duration: 7}
  replies.push(
    {projectV2Field: {...status, issueField: {id: 'IF', options: [option]}}},
    {
      projectV2Field: {
        type: 'ITERATION',
        id: 'F',
        name: 'Sprint',
        configuration: {
          iterations: [{...iteration, id: 'new'}],
          completedIterations: [],
        },
      },
    },
  )
  const orgField = await api.addIssueField('P', 'IF')
  expect(orgField.issueFieldId).toBe('IF')
  expect(orgField.options).toEqual([option])
  const field = await api.newField('P', {type: 'ITERATION', name: 'Sprint', options: [{...iteration, id: ''}]})
  expect(field.options?.[0]?.id).toBe('new')
  expect(calls[1]).toEqual([
    'createProjectV2Field',
    {
      dataType: 'ITERATION',
      projectId: 'P',
      name: 'Sprint',
      iterationConfiguration: {
        startDate: '2027-03-01',
        duration: 7,
        iterations: [{title: 'Week 1', startDate: '2027-03-01', duration: 7}],
      },
    },
  ])
})

test('status edits clear dates and validate ranges before sending', async () => {
  const input = {body: 'Shipping soon', status: 'ON_TRACK'}
  await expect(api.addStatus('P', {...input, startDate: '2027-03-08', targetDate: '2027-03-07'})).rejects.toThrow()
  await api.updateStatus('S', {...input, startDate: ''})
  await api.deleteStatus('S')
  expect(calls).toEqual([
    ['updateProjectV2StatusUpdate', {...input, statusUpdateId: 'S', startDate: null, targetDate: null}],
    ['deleteProjectV2StatusUpdate', {statusUpdateId: 'S'}],
  ])
})
