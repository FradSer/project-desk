import {expect, test} from 'bun:test'
import {sample} from './demo'
import {ghpmCommand, ghpmFilter, ghpmSkills, issueDraft, matchingViews, projectHealth} from './ghpm'
import {buildAIContext} from './aiContext'
import {viewRows} from './viewRows'
import {skillGuide} from './ghpmInstructions'

test('each bundled workflow has model guidance without its CLI or setup instructions', () => {
  for (const skill of ghpmSkills) {
    const guide = skillGuide(skill.id)
    expect(guide.length).toBeGreaterThan(100)
    expect(guide).not.toMatch(/gh (?:api|auth|project|issue)|ghpm\.json|\$HOME|\.sh\b|\bGITHUB_TOKEN\b/i)
  }
})

test('six bundled commands accept only an exact slash token and preserve argument text', () => {
  expect(ghpmSkills.map((s) => s.id)).toEqual([
    'ghpm-init',
    'ghpm-status',
    'ghpm-view',
    'ghpm-suggest',
    'ghpm-issue',
    'ghpm-work',
  ])
  for (const s of ghpmSkills) {
    const command = ghpmCommand('/' + s.id)
    expect(command).toEqual({...s, argument: ''})
    expect(ghpmCommand('/' + s.id + '-other')).toBeUndefined()
    expect(ghpmCommand('Discuss /' + s.id)).toBeUndefined()
  }
  expect(ghpmCommand(' /GHPM-WORK  #123\n  Keep the tests. ')).toMatchObject({
    id: 'ghpm-work',
    local: false,
    argument: '#123\n  Keep the tests.',
  })
})

test('the view picker prefers a saved view and recognizes unambiguous project filters', () => {
  const p = sample()
  const [overview, board] = p.views
  p.views.push({...overview, name: 'New board', id: 'custom'})
  expect(matchingViews(p.views, '')).toEqual(p.views)
  expect(matchingViews(p.views, 'BOARD')).toEqual([board])
  expect(matchingViews(p.views, 'boa')).toHaveLength(2)
  expect(matchingViews(p.views, 'new-board')[0].id).toBe('custom')
  expect(matchingViews(p.views, 'priority:High')).toEqual([])
  expect(ghpmFilter(p, 'priority:High')).toBe('priority:High')
  expect(ghpmFilter(p, 'In Progress')).toBe('status:"In Progress"')
  expect(ghpmFilter(p, '@alex')).toBe('assignee:alex')
  expect(ghpmFilter(p, '@me')).toBe('assignee:@me')
  expect(ghpmFilter(p, 'high')).toBe('priority:"high"')
  p.fields.push({id: 'risk', type: 'SINGLE_SELECT', name: 'Risk', options: [{id: 'r', name: 'High'}]})
  expect(ghpmFilter(p, 'high')).toBe('high')
})

test('local workload uses each visible selected item once, including every owner of open work', () => {
  const p = sample()
  const [a, b, c, merged, hidden] = p.items
  b.assignees.push(a.assignees[0])
  hidden.kind = 'Redacted'
  const archived = p.items.at(-1)!
  const view = {...p.views[0], group: 'Assignees'}
  const {visibleItems} = viewRows(p, view, [a, b, c, merged, hidden, archived], new Set(), new Set())
  const result = projectHealth(p, visibleItems, [], '')
  expect(result).toMatchObject({
    total: 4,
    open: 3,
    unassigned: [c],
    owners: [
      {login: 'alex', count: 2, active: 1},
      {login: 'mina', count: 1, active: 1},
    ],
    status: [
      {name: 'Todo', count: 2},
      {name: 'In Progress', count: 1},
      {name: 'Done', count: 1},
    ],
  })
  expect(projectHealth(p, visibleItems, [b.id, c.id], 'priority:High')).toMatchObject({
    total: 1,
    unassigned: [],
  })
  expect(projectHealth(p, visibleItems, [hidden.id, archived.id, 'missing'], '').total).toBe(0)
  expect(projectHealth(p, [], [], '').total).toBe(0)
})

test('reports include visible rows beyond the model budget but exclude hidden columns', () => {
  const p = sample()
  const items = Array.from({length: 240}, (_, index) => ({...p.items[index % 2], id: String(index)}))
  const board = {...p.views[1], hidden: ['In Progress']}
  const {visibleItems} = viewRows(p, board, items, new Set(), new Set())
  const result = projectHealth(p, visibleItems, [], '')
  expect(result.total).toBe(120)
  const snapshot = buildAIContext(p, board, visibleItems, [])
  expect(snapshot.total).toBe(result.total)
  expect(snapshot.count).toBeLessThan(snapshot.total)
})

test('the issue editor only receives a bounded title and markdown body from the reply', () => {
  expect(issueDraft('## Fix sync\r\n\r\n- [ ] Preserve edits\nrepoId: other')).toEqual({
    title: 'Fix sync',
    body: '- [ ] Preserve edits\nrepoId: other',
  })
  expect(issueDraft('   ')).toBeUndefined()
  expect(issueDraft('A'.repeat(257))).toBeUndefined()
})
