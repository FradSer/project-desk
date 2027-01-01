import {expect, test} from 'bun:test'
import {sameSource} from './aiContext'
import {
  chooseThread,
  currentThread,
  itemQuote,
  moveDraft,
  newThread,
  questionTitle,
  quoteDraft,
  restoreDrafts,
  setTabOpen,
  sharedDescription,
} from './aiThreads'
import {sample} from './demo'

test('New chat starts empty without reopening an unsent question or changing another scope', () => {
  const draft = {id: 'draft', title: '', question: 'Keep me', itemId: '102', chosen: true}
  const project = {id: 'project', title: ''}
  const fresh = newThread([project, draft], '102')
  expect(fresh).toEqual({id: fresh.id, title: '', itemId: '102'})
  const next = chooseThread([project, draft], fresh)
  expect(currentThread(next, '102')?.id).toBe(fresh.id)
  expect(next.find((t) => t.id === draft.id)?.question).toBe('Keep me')
  expect(newThread(next, '102').id).toBe(fresh.id)
  expect(newThread(next)).toBe(project)
})

test('Resuming after a provider change brings only the unsent text into a fresh chat with the same subject', () => {
  const project = {id: 'p', title: 'Project', chosen: true, question: 'Separate draft'}
  const existing = {id: 'other', itemId: '102', title: '', question: 'Another note'}
  const previous = {
    id: 'earlier',
    itemId: '102',
    title: 'Earlier thread',
    chosen: true,
    question: 'What if both devices are offline?',
    description: 'Only for the first model',
    readOnly: true,
    scope: 'old context',
    lines: [{role: 'assistant' as const, text: 'Earlier answer'}],
  }
  const next = moveDraft([project, previous, existing], previous)
  const current = currentThread(next, '102')!
  expect(current.id).not.toBe(previous.id)
  expect(current).toEqual({
    id: current.id,
    itemId: '102',
    title: '',
    chosen: true,
    unread: false,
    question: previous.question,
  })
  expect(currentThread(next)).toBe(project)
  expect(next.find((t) => t.id === existing.id)).toBe(existing)
  expect(next.find((t) => t.id === previous.id)).toMatchObject({...previous, chosen: false, question: ''})
})

test('Selecting a chat keeps message order and the current chat in each other panel', () => {
  const project = {id: 'p', title: 'Project', chosen: true}
  const latest = {id: 'a', title: 'Latest', itemId: '102', chosen: true}
  const older = {id: 'b', title: 'Older', itemId: '102', unread: true}
  const list = chooseThread([latest, project, older], older)
  expect(list.map((t) => t.id)).toEqual(['a', 'p', 'b'])
  expect(currentThread(list, '102')).toMatchObject({id: older.id, unread: false})
  expect(currentThread(list)).toBe(project)
  expect(currentThread(list, '103')).toBeUndefined()
  const next = chooseThread(list, {id: 'c', title: '', itemId: '103'})
  expect(currentThread(next, '102')?.id).toBe(older.id)
  expect(currentThread(next, '103')?.id).toBe('c')
  expect(
    currentThread(
      next.filter((t) => t.id !== 'b'),
      '102',
    )?.id,
  ).toBe(latest.id)
})

test('Covering a chat keeps its own draft when a second layer switches chats for the same subject', () => {
  for (const itemId of [undefined, '102']) {
    const a = {id: 'a', itemId, title: '', chosen: true, question: 'Keep this draft'}
    const b = {id: 'b', itemId, title: 'New discussion'}
    const other = {id: 'c', itemId: '103', title: 'Another item'}
    const list = chooseThread([a, b, other], b)
    expect(currentThread(list, itemId)?.id).toBe('b')
    expect(currentThread(list, itemId, a.id)?.question).toBe(a.question)
    expect(currentThread(list, itemId, other.id)?.id).toBe('b')
    const remaining = list.filter((t) => t.id !== a.id)
    expect(currentThread(remaining, itemId, a.id)?.id).toBe('b')
    expect(currentThread(chooseThread(list, a), itemId)?.id).toBe('a')
  }
})

test('Changing AI settings keeps each draft in its original scope without carrying over the old model context', () => {
  const project = {id: 'project', title: '', question: 'Compare my selection'}
  const issue = {
    id: 'issue',
    title: 'Earlier discussion',
    itemId: 'item-1',
    description: 'Only for the first model',
    scope: 'old settings',
    question: 'What should we verify?',
  }
  const saved = [{id: issue.id, title: issue.title, itemId: issue.itemId}]
  const list = restoreDrafts(saved, [project, issue])
  const active = list.find((t) => t.itemId === issue.itemId)!
  expect(list).toHaveLength(3)
  expect(active).toMatchObject({title: '', itemId: issue.itemId, question: issue.question})
  expect(active.id).not.toBe(issue.id)
  expect(active.description).toBeUndefined()
  expect(active.scope).toBeUndefined()
  expect(list.find((t) => t.question === project.question)?.itemId).toBeUndefined()
  expect(list.find((t) => t.id === issue.id)).toBe(saved[0])
})

test('Switching models reopens each layer on its own draft even when the original chats stay in history', () => {
  const a = {id: 'a', title: 'First', question: 'One'}
  const b = {id: 'b', title: 'Second', question: 'Two', chosen: true}
  const moved = new Map<string, string>()
  const saved = [a, b].map(({id, title}) => ({id, title}))
  const list = restoreDrafts(saved, [a, b], moved)
  for (const original of [a, b]) {
    const next = currentThread(list, undefined, moved.get(original.id))
    expect(next).toMatchObject({title: '', question: original.question})
    expect(next?.id).not.toBe(original.id)
    expect(currentThread(list, undefined, original.id)?.question).toBeUndefined()
  }
})

test('Resetting a provider preserves the most recent draft separately in every open chat scope', () => {
  const a = {id: 'a', title: '', itemId: 'a', question: 'Draft A'}
  const b = {id: 'b', title: '', itemId: 'b', question: 'Draft B'}
  const old = {...a, id: 'old', question: 'Earlier A'}
  const project = {id: 'project', title: 'Other chat'}
  const list = restoreDrafts([project], [a, b, old])
  expect(list.find((t) => t.itemId === 'a')?.question).toBe('Draft A')
  expect(list.find((t) => t.itemId === 'b')?.question).toBe('Draft B')
  expect(list.find((t) => !t.itemId)).toBe(project)
  expect(list.map((t) => t.question)).toContain('Earlier A')
})

test('a previous reply stays actionable only for the original preview, rows and selection', () => {
  const source = {viewId: 'a', viewName: 'Table', itemIds: ['first', 'second'], text: '{}'}
  expect(sameSource(source, {...source, itemIds: [...source.itemIds]})).toBeTrue()
  expect(sameSource(undefined, source)).toBeFalse()
  for (const next of [
    {selected: 'first'},
    {viewId: 'b'},
    {itemIds: ['second', 'first']},
    {text: 'new data'},
  ]) {
    expect(sameSource(source, {...source, ...next})).toBeFalse()
  }
})

test('description consent follows the reviewed text, never a later edit', () => {
  const source = {
    viewId: 'a',
    viewName: 'Table',
    itemIds: ['issue'],
    text: '{}\n{"description":"Reviewed text"}',
  }
  expect(sharedDescription(source)).toBe('Reviewed text')
  expect(sharedDescription({...source, text: '{}\n{"title":"Description omitted"}'})).toBeUndefined()
  expect(sharedDescription()).toBeUndefined()
})

test('Tab order is independent of activity and closing a tab preserves its conversation', () => {
  const ids = ['one', 'two', 'three']
  const expanded = setTabOpen(ids, 'four', true)
  expect(expanded).toEqual([...ids, 'four'])
  expect(setTabOpen(expanded, 'two', true)).toBe(expanded)
  expect(setTabOpen(expanded, 'missing', false)).toBe(expanded)
  const closed = setTabOpen(expanded, 'one', false)
  expect(closed).toEqual(['two', 'three', 'four'])
  expect(setTabOpen(closed, 'one', true)).toEqual(['two', 'three', 'four', 'one'])
  expect(ids).toEqual(['one', 'two', 'three'])
})

test('Tab titles never quote a selected passage as the topic', () => {
  expect(questionTitle('> private passage\n> second line\n\nHow could we test this?')).toBe(
    'How could we test this?',
  )
  expect(questionTitle('> private passage')).toBe('Quoted text')
  expect(questionTitle('  ')).toBe('')
  expect(questionTitle('One issue\n\nExplain the fix')).toBe('One issue')
})

test('Preview quotes include the exact project reference and title, without notes or description', () => {
  const {items} = sample()
  const issue = {...items[0], body: 'Private body', values: {notes: 'Local notes'}}
  expect(quoteDraft('Keep this', itemQuote(issue))).toBe(
    'Keep this\n\n> OrbitLab/orbit-desktop#102 Resume a workspace on a second device\n\n',
  )
  const pr = items.find((i) => i.kind === 'PullRequest')!
  expect(itemQuote(pr)).toBe(pr.repo!.nameWithOwner + '#' + pr.number + ' ' + pr.title)
  expect(itemQuote({number: 3, title: 'No repository'})).toBe('#3 No repository')
  expect(quoteDraft('', itemQuote({title: '/ghpm-work draft'}))).toBe('> /ghpm-work draft\n\n')
})

test('An attachment appends quoted text to the editable draft and rejects oversized or invalid content', () => {
  expect(quoteDraft('Prior question', ' line 1\r\nline 2 ')).toBe('Prior question\n\n> line 1\n> line 2\n\n')
  expect(quoteDraft('', '/ghpm-issue test', 'sample.md')).toBe('sample.md\n> /ghpm-issue test\n\n')
  for (const invalid of ['', '  ', 'a\0b', '\uFFFD', 'x'.repeat(4000)]) {
    expect(() => quoteDraft('draft', invalid)).toThrow()
  }
  expect(quoteDraft('', 'x'.repeat(3996))).toHaveLength(4000)
  expect(() => quoteDraft('new', 'x'.repeat(3996))).toThrow('4,000')
})
