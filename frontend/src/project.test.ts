import {afterEach, expect, mock, spyOn, test} from 'bun:test'
import {sample} from './demo'
import {
  editable,
  groupedHierarchy,
  keyFor,
  localSettings,
  mergeView,
  parseTarget,
  patchView,
  prepare,
  remember,
  repositoryOptions,
  stored,
  urlFor,
  type LocalView,
} from './project'
import {addToProject, changeField, changeMembership, editRelationship, updateFieldViews, updateItems} from './actions'
import * as bridge from './bridge'
import type {Field} from './model'
import {PartialWriteError} from './githubWrite'
import {readSample, readTarget, targetOf} from './workspace'

afterEach(() => mock.restore())

test('project links keep their owner kind and a requested saved view', () => {
  const target = parseTarget(' https://github.com/users/example/projects/42/views/8?filter=bug ')
  expect(target).toEqual({owner: 'example', number: 42, user: true, viewNumber: 8})
  expect(urlFor(parseTarget('example#12'))).toBe('https://github.com/orgs/example/projects/12')
  expect(parseTarget('https://github.com/orgs/example/projects/12/', true).user).toBe(false)
  for (const s of ['../org#1', 'org#0', 'org#2147483648', 'https://other.example/orgs/test/projects/3', 'x/1/add'])
    expect(() => parseTarget(s)).toThrow()
})

function withStorage(check: () => void) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const values = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {getItem: (k: string) => values.get(k), setItem: (k: string, v: string) => values.set(k, v)},
  })
  try {
    check()
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
}

test('Orbit starts offline and keeps the last project and repository choices separate', () => {
  withStorage(() => {
    expect(readTarget()).toBeNull()
    const p = readSample()
    expect(p).toMatchObject({id: 'demo', title: 'Orbit', url: ''})
    expect(p.views.map((v) => v.layout)).toContain('ROADMAP_LAYOUT')
    remember('desk:lastProject', targetOf(parseTarget('example#23', true)))
    expect(readTarget()).toEqual({owner: 'example', number: 23, user: true})
    remember(keyFor(p) + ':repository', p.repositories[1].id)
    expect(repositoryOptions(p).defaultRepo).toEqual(p.repositories[1])
    expect(repositoryOptions({...p, id: 'other'}).defaultRepo).toEqual(p.repositories[0])
    expect(repositoryOptions({...p, viewer: {id: 'another', login: 'another'}}).defaultRepo).toEqual(p.repositories[0])
  })
})

test('Orbit field edits preserve matching option IDs, values and view references', async () => {
  const p = sample()
  const field = {
    id: '',
    name: 'Audience',
    type: 'MULTI_SELECT',
    options: [
      {id: '', name: 'Design'},
      {id: '', name: 'Support'},
    ],
  }
  const original = (await changeField(p, false, {kind: 'create', field}))!
  const [design, support] = original.options!
  expect(original.id).toBeTruthy()
  expect(design.id).toBeTruthy()
  expect(support.id).not.toBe(design.id)
  p.items[0].values[original.id] = design.id + ',' + support.id
  p.items[1].values[original.id] = support.id
  p.views[0].fields.push(original.name)
  const updated = (await changeField(p, false, {
    kind: 'update',
    original,
    field: {...original, name: 'Teams', options: [design]},
  }))!
  expect(p.items[0].values[original.id]).toBe(design.id)
  expect(p.items[1].values[original.id]).toBeUndefined()
  expect(p.views[0].fields).toContain('Teams')
  await expect(changeField(p, false, {kind: 'remove', original})).rejects.toThrow('field changed')
  await changeField(p, false, {kind: 'remove', original: updated})
  expect(p.views[0].fields).not.toContain('Teams')
  expect(p.items[0].values[original.id]).toBeUndefined()
  await expect(changeField(p, false, {kind: 'remove', original: updated})).rejects.toThrow('field was removed')
})

test('linking an organization field sends its source ID and retains the returned project field ID', async () => {
  const p = sample()
  const field = {id: 'source', name: 'Audience', type: 'TEXT', isIssueField: true}
  const send = spyOn(bridge, 'graphql').mockResolvedValue({
    createProjectV2IssueField: {projectV2Field: {...field, id: 'linked', issueField: {id: field.id}}},
  })
  await changeField(p, true, {kind: 'link', field})
  expect(send).toHaveBeenCalledTimes(1)
  expect(send.mock.calls[0][1]).toEqual({input: {projectId: p.id, issueFieldId: 'source'}})
  expect(p.fields.at(-1)).toMatchObject({id: 'linked', issueFieldId: 'source'})
})

test('renamed fields survive refresh without pinning shared settings to the device', () => {
  withStorage(() => {
    const p = sample()
    const key = keyFor(p) + ':views'
    const saved = () => stored<Record<string, LocalView>>(key, {})
    const settings = {
      all: {
        group: 'Priority',
        slice: 'Priority',
        sort: [{field: 'Priority', direction: 'ASC'}],
        widths: {Priority: 150},
      },
      board: {column: 'Priority', limits: {High: 2}, hidden: ['Low'], sum: 'Estimate'},
      roadmap: {start: 'Start date', end: 'Target date'},
    }
    remember(key, settings)
    const live = prepare(p, saved())
    updateFieldViews(live, true, 'Priority', 'Importance')
    updateFieldViews(live, true, 'Start date', 'Kickoff')
    updateFieldViews(live, true, 'Target date', 'Deadline')
    expect(live.views[0].fields).toContain('Importance')
    expect(live.views[0].widths).toEqual({Importance: 150})
    expect(saved()).toEqual({
      all: {
        group: 'Importance',
        slice: 'Importance',
        sort: [{field: 'Importance', direction: 'ASC'}],
        widths: {Importance: 150},
      },
      board: {...settings.board, column: 'Importance'},
      roadmap: {start: 'Kickoff', end: 'Deadline'},
    })
    const refreshed = prepare(p, saved())
    expect(refreshed.views[0].group).toBe('Importance')
    expect(refreshed.views[3].start).toBe('Kickoff')
    expect(p.views[0].fields).toContain('Priority')
  })
})

test('deleting a field retires its overrides and preserves other columns and accounts', () => {
  withStorage(() => {
    const p = sample()
    p.fields = p.fields.filter((field) => field.name !== 'Type')
    p.views[0].fields = p.views[0].fields.filter((name) => name !== 'Type')
    p.views[1].column = 'Priority'
    const key = keyFor(p) + ':views'
    const other = keyFor({...p, viewer: {id: 'other', login: 'other'}}) + ':views'
    const settings = {
      all: {
        group: 'Priority',
        sort: [
          {field: 'Priority', direction: 'ASC'},
          {field: 'Title', direction: 'DESC'},
        ],
        widths: {Priority: 155, Title: 425},
        typeIndex: 6,
      },
      board: {limits: {High: 2}, hidden: ['Low'], hierarchy: true},
    }
    remember(key, settings)
    remember(other, settings)
    const live = prepare(p, stored(key, {}))
    updateFieldViews(live, true, 'Priority')
    expect(live.views[0].fields).not.toContain('Priority')
    expect(live.views[1].limits).toBeUndefined()
    expect(stored(key, {})).toEqual({
      all: {sort: [{field: 'Title', direction: 'DESC'}], widths: {Title: 425}, typeIndex: 5},
      board: {hierarchy: true},
    })
    expect(stored(other, {})).toEqual(settings)
    updateFieldViews(p, false, 'Title', 'Example')
    expect(stored<Record<string, LocalView>>(key, {}).all.widths).toEqual({Title: 425})
  })
})

test('a missing Type field is available without overriding shared columns or local preferences', () => {
  const p = sample()
  p.fields = p.fields.filter((f) => f.name !== 'Type')
  for (const v of p.views) v.fields = v.fields.filter((f) => f !== 'Type')
  const initial = prepare(p)
  expect(initial.views).toEqual(p.views)
  expect(initial.fields.at(-1)).toEqual({id: 'virtual-type', name: 'Type', type: 'ISSUE_TYPE'})
  const first = initial.views[0]
  const added = {...first, fields: ['Title', 'Type', ...first.fields.slice(1)]}
  const saved = localSettings(added, first)
  const ready = prepare(p, {[first.id]: saved}, ['board', 'all'])
  expect(ready.views[0].name).toBe('Board')
  expect(ready.views[1].fields).toEqual(added.fields)
  expect(prepare(p, {[first.id]: localSettings(first, added, saved)}).views[0]).toEqual(first)
  const shared = sample()
  expect(prepare(shared, {[first.id]: {typeIndex: -1}}).views).toEqual(shared.views)
  expect(ready.fields.filter((f) => f.name === 'Type')).toHaveLength(1)
})

test('repository defaults respect the project, visible choices and local overrides', () => {
  const p = sample()
  expect(repositoryOptions(p, '').defaultRepo).toEqual(p.repositories[0])
  expect(repositoryOptions(p, 'gone').defaultRepo).toEqual(p.repositories[0])
  expect(p.items[0].repo).toEqual(repositoryOptions({...p, repositories: []}, '').defaultRepo)
  expect(repositoryOptions(p, p.repositories[1].id).defaultRepo).toEqual(p.repositories[1])
  expect(repositoryOptions({...p, user: true}, '').defaultRepo).toEqual(p.repositories[0])
  expect(repositoryOptions({...p, repositories: [], items: []}, '').defaultRepo).toBeUndefined()
})

test('a local sort never overwrites a collaborator’s project changes', () => {
  const base = sample().views[0]
  const sort = [{field: 'Status', direction: 'ASC' as const}]
  const draft = patchView(base, {sort})
  expect(mergeView(base, draft)).not.toBe(base)
  expect(mergeView(base, patchView(base, {sort: base.sort}, draft))).toBe(base)
  const synced = {...base, sort}
  expect(mergeView(synced, draft)).toBe(synced)
  const server = {...base, name: 'Shared', filter: 'is:issue', fields: ['Title', 'Assignees']}
  expect(mergeView(server, draft, true)).toEqual({...server, sort})
  const more = patchView(server, {filter: 'is:pr'}, draft)
  expect(mergeView(server, more, true)).toEqual({...server, sort, filter: 'is:pr'})
  expect(() => mergeView({...server, filter: 'is:closed'}, more, true)).toThrow('filter changed')
  const revert = patchView(server, {filter: server.filter}, more)
  expect(mergeView({...server, filter: 'is:closed'}, revert, true).filter).toBe('is:closed')
})

test('local view overrides use stable types and retain an explicit ungroup', () => {
  const view = sample().views[0]
  const local = localSettings(view)
  expect(local.widths).toBeUndefined()
  expect(local.limits).toBeUndefined()
  expect(local.hierarchy).toBeUndefined()
  expect(local.sort).toEqual([])
  const v = localSettings(view, {...view, group: 'Repository'}, {widths: {Title: 400}})
  expect(v).toEqual({group: '', widths: {Title: 400}})
})

test('item permissions are separate from project fields', () => {
  const p = sample()
  const item = {...p.items[0], permissions: {label: false, fields: false, assign: false}}
  const field = (name: string) => p.fields.find((f) => f.name === name)!
  expect(editable(field('Labels'), item)).toBeFalse()
  expect(editable(field('Assignees'), item)).toBeFalse()
  expect(editable({...field('Priority'), isIssueField: true, issueFieldId: 'priority'}, item)).toBeFalse()
  expect(editable(field('Status'), item)).toBeTrue()
  expect(editable(field('Status'), {...item, kind: 'Redacted'})).toBeFalse()
})

test('hierarchy preserves each item once and rejects cycles before writing', async () => {
  const p = sample(),
    parent = p.items[7],
    child = p.items[20]
  const g = groupedHierarchy(p.items, new Set([parent.id]))
  expect(g.map((r) => r.item.id)).toHaveLength(p.items.length)
  expect(g.find((r) => r.item === child)?.depth).toBe(1)
  const send = spyOn(bridge, 'graphql')
  await expect(Promise.resolve(editRelationship(child.id, parent.contentId, true)(p, true))).rejects.toThrow(
    'ancestor',
  )
  expect(send).not.toHaveBeenCalled()
})

test('explicitly dropping into No status overrides a filtered view and sample defaults', async () => {
  const p = sample(),
    status = p.fields.find((f) => f.name === 'Status')!
  const change = addToProject({title: 'Plan'}, {...p.views[0], filter: 'status:Todo'}, [{field: status, value: null}])
  await change(p, false)
  expect(p.items.at(-1)?.values.status).toBeUndefined()
  const ops: string[] = []
  spyOn(bridge, 'graphql').mockImplementation(async <T>(query: string, variables?: Record<string, unknown>) => {
    const name = query.includes('AddProjectV2DraftIssue')
      ? 'addProjectV2DraftIssue'
      : 'clearProjectV2ItemFieldValue'
    ops.push(name)
    if (ops.length === 2) expect(variables?.input).toEqual({projectId: 'demo', itemId: 'new', fieldId: 'status'})
    return {[name]: {projectItem: {id: 'new'}}} as T
  })
  await change(p, true)
  expect(ops).toEqual(['addProjectV2DraftIssue', 'clearProjectV2ItemFieldValue'])
})

test('a row repeated in two assignee groups only sends one membership change', async () => {
  const p = sample(),
    id = p.items[0].id
  const send = spyOn(bridge, 'graphql').mockResolvedValue({deleteProjectV2Item: {}})
  await changeMembership([id, id], 'remove')(p, true)
  expect(send).toHaveBeenCalledTimes(1)
  expect(p.items.some((i) => i.id === id)).toBeFalse()
  await expect(Promise.resolve(changeMembership([p.items[0].id, 'missing'], 'remove')(p, true))).rejects.toThrow(
    'no longer',
  )
  expect(send).toHaveBeenCalledTimes(1)
})

test('a forbidden field fails before the batch and a partial batch reports progress', async () => {
  const p = sample(),
    ids = p.items.slice(0, 2).map((i) => i.id)
  const field: Field = {id: 'points', name: 'Estimate', type: 'NUMBER'}
  const send = spyOn(bridge, 'graphql')
    .mockResolvedValueOnce({updateProjectV2ItemFieldValue: {}})
    .mockRejectedValueOnce(new Error('unavailable'))
  await expect(
    Promise.resolve(updateItems(ids, [{field: {...field, type: 'TITLE'}, value: 'x'}])(p, true)),
  ).rejects.toThrow('cannot be edited')
  expect(send).not.toHaveBeenCalled()
  await expect(Promise.resolve(updateItems(ids, [{field, value: 0}])(p, true))).rejects.toBeInstanceOf(
    PartialWriteError,
  )
  expect(send).toHaveBeenCalledTimes(2)
  expect(p.items[0].values.points).toBe(0)
  expect(p.items[1].values.points).not.toBe(0)
})
