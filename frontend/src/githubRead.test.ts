import {afterEach, expect, mock, spyOn, test} from 'bun:test'
import * as bridge from './bridge'
import {
  choices,
  extras,
  findRepository,
  listIssueFields,
  listProjects,
  loadProject,
  parseRepositoryName,
  readComments,
  searchItems,
} from './githubRead'
import type {Item} from './model'
import {Desktop} from './mygo'

afterEach(() => mock.restore())

function respond(handler: (query: string, variables: Record<string, unknown>) => unknown) {
  return spyOn(bridge, 'graphql').mockImplementation(async <T>(query: string, variables = {}) => {
    if (!query.trim().startsWith('query ')) throw new Error('Unexpected write')
    return handler(query, variables) as T
  })
}

const page = (nodes: unknown[] = [], endCursor: string | null = null) => ({
  nodes,
  pageInfo: {hasNextPage: !!endCursor, endCursor},
})
const result = (nodes: unknown[], cursor?: string) => ({node: {page: page(nodes, cursor)}})
const repo = {id: 'r', nameWithOwner: 'org/repo', isPrivate: true}
const project = {
  id: 'p',
  title: 'Test',
  number: 42,
  canUpdate: false,
  readme: null,
  shortDescription: null,
  fields: page(),
  views: page(),
  repositories: page([repo]),
  statusUpdates: page(),
}
const root = {owner: 'org', number: 42}

test('Stop reaches the in-flight MyGo request for project data and discussion pages', async () => {
  const call = spyOn(Desktop.graphQL, 'with').mockImplementation(({signal}) => () =>
    new Promise((_, reject) => {
      signal!.addEventListener('abort', () => reject(signal!.reason), {once: true})
    }),
  )
  for (const read of [
    (signal: AbortSignal) => loadProject(root, signal),
    (signal: AbortSignal) => readComments({kind: 'Issue', contentId: 'issue'} as Item, signal),
  ]) {
    const controller = new AbortController()
    const waiting = read(controller.signal)
    controller.abort()
    await expect(waiting).rejects.toMatchObject({name: 'AbortError'})
    expect(call).toHaveBeenLastCalledWith({signal: controller.signal})
  }
  expect(call).toHaveBeenCalledTimes(2)
})

test('stopping a project refresh prevents new GitHub requests after metadata or a partial page', async () => {
  for (const stopAt of ['metadata', 'items']) {
    const controller = new AbortController()
    const requests: string[] = []
    const send = respond((query, {after}) => {
      requests.push(String(after ?? 'initial'))
      if (query.includes('query LoadProject')) {
        if (stopAt === 'metadata') controller.abort()
        return {account: {project}}
      }
      if (query.includes('items(')) {
        controller.abort()
        return result([], 'should-not-load')
      }
      return result([])
    })
    await expect(loadProject(root, controller.signal)).rejects.toMatchObject({name: 'AbortError'})
    expect(requests).not.toContain('should-not-load')
    if (stopAt === 'metadata') expect(requests).toHaveLength(1)
    else expect(requests.length).toBeGreaterThan(1)
    send.mockRestore()
  }
})

test('Project reads use project item IDs, content IDs and field IDs separately, including later pages', async () => {
  const priority = {
    id: 'f1',
    name: 'Priority',
    type: 'SINGLE_SELECT',
    isIssueField: true,
    options: [{id: 'local', name: 'High'}],
    issueField: {id: 'owner-id', options: [{id: 'global', name: 'High'}]},
  }
  const iteration = {
    id: 'f2',
    name: 'Sprint',
    type: 'ITERATION',
    configuration: {
      iterations: [{id: 'i', name: 'Now'}],
      completedIterations: [{id: 'past', name: 'Past'}],
    },
  }
  const view = {
    id: 'v',
    name: 'Board',
    number: 2,
    layout: 'BOARD_LAYOUT',
    filter: 'is:open',
    configuration: {visibleFields: page([{name: 'Title'}, null], 'visible')},
    groupByFields: page([{name: 'Repository'}]),
    verticalGroupByFields: page([{name: 'Status'}]),
    sortByFields: page([{field: {name: 'Created'}, direction: 'DESC'}]),
  }
  const row = {
    id: 'item',
    archived: false,
    createdAt: 'added',
    updatedAt: 'edited',
    fieldValues: page(
      [
        {field: {id: 'f1'}, issueFieldValue: {optionId: 'local', name: 'High'}},
        {field: {id: 'f2'}, iterationId: 'past'},
        {field: {id: 'f3'}, number: 0},
        {
          field: {id: 'f4'},
          options: [
            {id: '1', name: 'A'},
            {id: '2', name: 'B'},
          ],
        },
        {field: {id: 'f7'}, optionId: 'key', name: 'Reused name'},
        null,
        {},
      ],
      'more-fields',
    ),
    content: {
      kind: 'Issue',
      id: 'issue',
      title: 'First',
      repo,
      createdAt: 'opened',
      updatedAt: 'commented',
      issueState: 'OPEN',
      assignees: page(),
      labels: page(),
      progress: {completed: 1, total: 3},
      closedByPullRequestsReferences: page([{id: 'pr', state: 'MERGED', number: 10}]),
    },
  }
  const request = respond((query, {id, after}) => {
    if (query.includes('query LoadProject'))
      return {
        viewer: {login: 'viewer'},
        account: {
          login: 'Org',
          project: {
            ...project,
            fields: page([priority], 'fields'),
            views: page([view]),
            statusUpdates: page([{id: 's', status: 'ON_TRACK', creator: {login: 'me'}, body: null}]),
          },
        },
      }
    if (query.includes('page: workflows(')) return result([{id: 'w', name: 'Done', enabled: true, number: 3}])
    if (id === 'v' && after === 'visible')
      return {node: {configuration: {visibleFields: page([{name: 'Priority'}])}}}
    if (id === 'p' && after === 'fields')
      return result([
        iteration,
        {
          id: 'f7',
          type: 'SINGLE_SELECT',
          name: 'Group',
          options: [
            {id: 'other', name: 'Reused name'},
            {id: 'key', name: 'Renamed'},
          ],
        },
      ])
    if (id === 'p' && !after) {
      expect(query).toContain('archivedStates: [NOT_ARCHIVED, ARCHIVED]')
      return result([row], 'more-items')
    }
    if (id === 'p' && after === 'more-items')
      return result([
        {
          id: 'pr1',
          archived: true,
          fieldValues: page(),
          content: {
            id: 'pr',
            kind: 'PullRequest',
            isDraft: true,
            prState: 'OPEN',
            assignees: page(),
            labels: page(),
            reviewRequests: page([{requestedReviewer: {slug: 'dev'}}]),
          },
        },
        {id: 'd1', content: {id: 'draft', kind: 'DraftIssue', assignees: page()}, fieldValues: page()},
        {id: 'secret', content: null},
        null,
      ])
    if (id === 'item' && after === 'more-fields')
      return result([
        {field: {id: 'f5'}, text: 'Review'},
        {field: {id: 'f6'}, issueFieldValue: {date: '2026-12-01'}},
      ])
    throw new Error('Unexpected query')
  })
  const loaded = await loadProject(root)
  expect(loaded.canUpdate).toBeFalse()
  expect(loaded.readme).toBe('')
  expect(loaded.owner).toBe('Org')
  expect(loaded.fields[0]).toMatchObject({issueFieldId: 'owner-id', options: [{id: 'global', name: 'High'}]})
  expect(loaded.fields[1].options?.map((o) => o.id)).toEqual(['i', 'past'])
  expect(loaded.views[0]).toMatchObject({
    fields: ['Title', 'Priority'],
    filter: 'is:open',
    column: 'Status',
    group: 'Repository',
    sort: [{field: 'Created', direction: 'DESC'}],
  })
  expect(loaded.items).toHaveLength(4)
  expect(loaded.items[0]).toMatchObject({
    id: 'item',
    contentId: 'issue',
    createdAt: 'opened',
    updatedAt: 'commented',
    values: {f1: 'global', f2: 'past', f3: 0, f4: '1,2', f5: 'Review', f6: '2026-12-01', f7: 'key'},
    progress: {completed: 1, total: 3},
    linked: [{number: 10}],
  })
  expect(loaded.items[1]).toMatchObject({
    kind: 'PullRequest',
    state: 'OPEN',
    isDraft: true,
    archived: true,
    reviewers: ['dev'],
  })
  expect(loaded.items[2]).toMatchObject({kind: 'DraftIssue', labels: [], assignees: []})
  expect(loaded.items[3]).toMatchObject({kind: 'Redacted', contentId: '', values: {}})
  expect(loaded.statusUpdates[0]).toMatchObject({author: 'me', body: ''})
  expect(loaded.workflows[0].enabled).toBeTrue()
  expect(request.mock.calls[0][0]).toContain('configuration { visibleFields(')
  expect(request).toHaveBeenCalledTimes(7)
})

test('Repository permissions stay independent of project access, nullable roles and drafts', async () => {
  const row = (kind: string, flags: object) => ({
    id: kind,
    fieldValues: page(),
    content: {id: kind, kind, assignees: page(), ...flags},
  })
  respond((query) => {
    if (query.includes('query LoadProject')) {
      expect(query).toContain('canClose: viewerCanClose')
      expect(query).toContain('canReopen: viewerCanReopen')
      return {account: {login: 'org', project: {...project, canUpdate: true, canClose: false, canReopen: true}}}
    }
    if (query.includes('page: workflows(')) return result([])
    expect(query).toContain('assign: viewerCanAssign')
    expect(query).toContain('fields: viewerCanSetFields')
    expect(query).toContain('milestoneAllowed: viewerCanSetMilestone')
    return result([
      row('Issue', {
        assign: false,
        close: false,
        reopen: true,
        label: true,
        update: false,
        fields: false,
        milestoneAllowed: true,
        type: null,
        metadata: false,
      }),
      row('PullRequest', {assign: true, close: true, reopen: false, label: false, update: true}),
      row('DraftIssue', {}),
    ])
  })
  const loaded = await loadProject(root)
  expect(loaded).toMatchObject({canUpdate: true, canClose: false, canReopen: true})
  const [issue, pr, draft] = loaded.items
  expect(issue.permissions).toMatchObject({
    assign: false,
    close: false,
    reopen: true,
    label: true,
    update: false,
    fields: false,
    milestone: true,
    metadata: false,
  })
  expect(issue.permissions?.type).toBeUndefined()
  expect(pr.permissions).toMatchObject({assign: true, close: true, reopen: false, label: false, update: true})
  expect(pr.permissions?.milestone).toBeUndefined()
  expect(draft.permissions).toBeUndefined()
})

test('Organization field discovery preserves issue-owned IDs and paginates', async () => {
  respond((query, variables) => {
    if (variables.owner === 'me') {
      expect(query).toContain('account: user(')
      return {account: {id: 'user', issueFields: null}}
    }
    if (query.includes('query IssueFields'))
      return {
        account: {
          id: 'org',
          issueFields: page(
            [{id: 'priority', name: 'Priority', type: 'SINGLE_SELECT', options: [{id: 'low', name: 'Low'}]}],
            'more',
          ),
        },
      }
    expect(variables).toEqual({id: 'org', after: 'more'})
    return result([{id: 'start', name: 'Start date', type: 'DATE'}])
  })
  expect(await listIssueFields('me', true)).toEqual([])
  const fields = await listIssueFields('org')
  expect(fields[0]).toMatchObject({
    issueFieldId: 'priority',
    isIssueField: true,
    options: [{id: 'low', name: 'Low'}],
  })
  expect(fields[1]).toMatchObject({issueFieldId: 'start', type: 'DATE'})
})

test('Restricted workflows do not make a readable project unavailable', async () => {
  respond((query) => {
    if (query.includes('query LoadProject')) return {account: {login: 'org', project}}
    if (query.includes('page: workflows(')) throw new Error('Forbidden')
    return result([])
  })
  const loaded = await loadProject(root)
  expect(loaded.workflows).toEqual([])
  expect(loaded.warnings?.[0]).toContain('workflows')
})

test('A missing project is an actionable error, never an empty workspace', async () => {
  const request = respond(() => ({account: {project: null}}))
  await expect(loadProject({...root, user: true})).rejects.toThrow('Cannot access org project #42')
  expect(request.mock.calls[0][0]).toContain('account: user(')
  expect(request).toHaveBeenCalledTimes(1)
})

test('Owner pagination retains owner data and stops when GitHub repeats a cursor', async () => {
  let repeat = false
  respond((query, variables) => {
    if (query.includes('query ListProjects'))
      return {
        account: {id: 'owner', login: 'Me', projectsV2: page([project], 'next')},
      }
    expect(variables).toEqual({id: 'owner', after: 'next'})
    return result([{...project, id: 'second', number: 55}], repeat ? 'next' : undefined)
  })
  const projects = await listProjects('me', true)
  expect(projects.map((p) => [p.owner, p.number, p.user])).toEqual([
    ['Me', 42, true],
    ['Me', 55, true],
  ])
  repeat = true
  await expect(listProjects('me', true)).rejects.toThrow('page cursor')
})

test('An inaccessible continuation cannot masquerade as a complete result', async () => {
  respond((query) =>
    query.includes('query ListProjects')
      ? {account: {id: 'o', login: 'Org', projectsV2: page([project], 'more')}}
      : {node: {page: null}},
  )
  await expect(listProjects('Org', false)).rejects.toThrow('next page')
})

test('empty nodes do not end a connection early and inaccessible parent nodes stop the read', async () => {
  const request = respond((query, {after}) => {
    if (query.includes('query ListProjects'))
      return {account: {id: 'org', login: 'Org', projectsV2: {nodes: null, pageInfo: page([], 'a').pageInfo}}}
    if (after === 'a') return result([null], 'b')
    return {node: null}
  })
  await expect(listProjects('Org', false)).rejects.toThrow('Organization is no longer accessible')
  expect(request.mock.calls.map(([, variables]) => variables)).toEqual([
    {owner: 'Org'},
    {id: 'org', after: 'a'},
    {id: 'org', after: 'b'},
  ])
})

test('Editor choices and issue details page independently and handle missing actors', async () => {
  respond((query, {id, after}) => {
    if (query.includes('query Choices'))
      return {
        node: {
          assignableUsers: page([{login: 'a'}], 'users'),
          labels: null,
          milestones: page(),
          issueTypes: page([
            {name: 'Bug', isEnabled: true},
            {name: 'Old', isEnabled: false},
          ]),
        },
      }
    if (id === 'r' && after === 'users') return result([{login: 'b'}])
    if (query.includes('query ItemDetails') && id === 'issue')
      return {
        node: {
          comments: page([{author: null, body: 'A'}], 'replies'),
          subIssues: page([{id: 'child'}]),
        },
      }
    if (id === 'issue' && after === 'replies') return result([{author: {login: 'me'}, body: 'B'}])
    throw new Error('Unexpected query')
  })
  expect(await choices(repo)).toMatchObject({
    assignees: [{login: 'a'}, {login: 'b'}],
    labels: [],
    issueTypes: [{name: 'Bug'}],
  })
  const details = await extras({kind: 'Issue', contentId: 'issue'} as Item)
  expect(details.comments.map((c) => c.author)).toEqual(['ghost', 'me'])
  expect(details.children[0].id).toBe('child')
  expect(await extras({kind: 'DraftIssue'} as Item)).toEqual({comments: [], children: []})
})

test('discussion reads fetch only the requested comments and stop before the next page on cancellation', async () => {
  const controller = new AbortController()
  const request = respond((query, {id}) => {
    expect(query).toContain('comments(')
    expect(query).not.toContain('subIssues')
    expect(id).toBe('issue')
    controller.abort()
    return result([{author: null, body: 'A'}], 'next')
  })
  await expect(
    readComments({kind: 'Issue', contentId: 'issue'} as Item, controller.signal),
  ).rejects.toMatchObject({name: 'AbortError'})
  expect(await readComments({kind: 'DraftIssue'} as Item)).toEqual([])
  expect(request).toHaveBeenCalledTimes(1)
})

test('Exact issue URLs, shorthand and text searches use variables and filter inaccessible nodes', async () => {
  const ref = {kind: 'PullRequest', id: 'pr', prState: 'MERGED', repo}
  const queryText = 'repo:org/repo "issue"'
  const request = respond((query, variables) => {
    if (query.includes('query LookupItem')) {
      expect(variables).toEqual({owner: 'org', name: 'repo', number: 28})
      return {repository: {issueOrPullRequest: ref}}
    }
    if (query.includes('query SearchItems')) {
      expect(query).not.toContain(queryText)
      expect(variables.query).toBe(queryText)
      return {search: {nodes: [ref, null, {kind: 'Issue', issueState: 'CLOSED'}]}}
    }
    expect(variables).toEqual({owner: 'org', name: 'repo'})
    return {repository: repo}
  })
  expect(await searchItems('  ')).toEqual([])
  for (const term of ['org/repo#28', 'https://github.com/org/repo/pull/28#discussion']) {
    expect(await searchItems(term)).toMatchObject([{kind: 'PullRequest', id: 'pr', state: 'MERGED', repo}])
  }
  expect((await searchItems(queryText)).map((i) => i.state)).toEqual(['MERGED', 'CLOSED'])
  expect(await findRepository('org/repo')).toEqual(repo)
  await expect(findRepository('https://invalid.test/org/repo')).rejects.toThrow('owner/name')
  expect(request).toHaveBeenCalledTimes(4)
})

test('repository links normalize GitHub URLs and reject other paths before lookup', () => {
  for (const input of ['OrbitLab/orbit-desktop', ' https://github.com/OrbitLab/orbit-desktop/ '])
    expect(parseRepositoryName(input)).toBe('OrbitLab/orbit-desktop')
  for (const input of ['owner/', 'https://example.com/org/repo', 'org/repo/issues', 'org/repo?tab=wiki'])
    expect(() => parseRepositoryName(input)).toThrow('owner/name')
})
