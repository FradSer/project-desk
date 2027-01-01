import {expect, spyOn, test} from 'bun:test'
import {renderToStaticMarkup} from 'react-dom/server'
import * as settings from './aiSettings'
import * as project from './project'
import * as ui from './ui'
import {descriptionExtract} from './ItemSummary'
import {ViewTabs} from './ViewBar'
import {Board} from './Board'
import {boardRows} from './viewRows'
import type {Project} from './model'
import {WorkspaceFrame} from './WorkspaceFrame'
import {sample} from './demo'
import {DeskContext, type useDesk} from './desk'
import {itemEntry, type Panel} from './panels'

function renderWorkspace(p: Project, panels: Panel[]) {
  const value: Partial<ReturnType<typeof useDesk>> = {
    p,
    page: 'project',
    panels,
    view: p.views[0],
    items: p.items,
    visibleItems: p.items,
    selected: [],
    canAskItem: () => true,
  }
  return renderToStaticMarkup(
    <DeskContext.Provider value={value as ReturnType<typeof useDesk>}>
      <WorkspaceFrame dark toggle={() => {}}>
        <ViewTabs />
      </WorkspaceFrame>
    </DeskContext.Provider>,
  )
}

test('The bottom toolbar has one Ask AI launcher and only editors can create views', () => {
  const p = sample()
  const html = renderWorkspace(p, [])
  expect(html.match(/<h1>/g)).toHaveLength(1)
  expect(html.split('</header>')[0]).not.toContain('aria-label="Ask AI"')
  expect(html.split('aria-label="AI chats"')[1]).toContain('aria-label="Ask AI"')
  expect(html.match(/aria-label="Ask AI"/g)).toHaveLength(1)
  expect(html).toContain('aria-label="New view"')
  expect(renderWorkspace({...p, canUpdate: false}, [])).not.toContain('aria-label="New view"')
})

test('The board offers a preview for each accessible card without opening a panel', () => {
  const p = sample()
  const view = p.views.find((v) => v.layout === 'BOARD_LAYOUT')!
  const items = [
    p.items[0],
    p.items.find((i) => i.kind === 'PullRequest')!,
    p.items.find((i) => i.kind === 'DraftIssue')!,
    {...p.items[1], id: 'restricted', kind: 'Redacted' as const},
  ]
  const desk = {p, view, items, selectedIds: new Set<string>(), board: boardRows(p, view, items)}
  const html = renderToStaticMarkup(
    <DeskContext.Provider value={desk as ReturnType<typeof useDesk>}>
      <Board />
    </DeskContext.Provider>,
  )
  expect(html.match(/data-peek-button=/g)).toHaveLength(3)
  expect(html).toContain('aria-label="Preview #102"')
  expect(html).toContain('aria-label="Preview #' + items[1].number + '"')
  expect(html).toContain('aria-label="Preview draft"')
  expect(html).not.toContain('data-peek="restricted"')
  expect(html).not.toContain('class="issuePeek"')
})

test('Issue navigation uses named Octicons and keeps write actions explicit', () => {
  const p = sample()
  const item = {...p.items[0], url: 'https://github.com/OrbitLab/orbit-desktop/issues/102'}
  const html = renderWorkspace(p, [
    {kind: 'ai', id: 'ai:'},
    {...itemEntry([], item.id), item},
  ]).split('<div class="item-shade"').at(-1)!
  const header = html.split('class="detail-scroll"')[0]
  for (const icon of ['arrow-left', 'comment-ai', 'mark-github', 'screen-full', 'x']) {
    expect(header).toContain('octicon-' + icon + '"')
  }
  expect(header).toContain('>Back to Ask AI<')
  expect(header).toContain('aria-label="Ask AI"')
  expect(header).toContain('>View on GitHub<')
  expect(header).not.toContain('data-component="text"')
  expect(html).toContain('>Edit title<')
  expect(html).toContain('>Create sub-issue<')
  expect(html).toContain('aria-label="Add existing"')
  expect(html).toContain('>Close issue<')
  expect(html).toContain('>Comment<')
})

test('Issues, pull requests and drafts get one summary immediately before a saved description', () => {
  const p = sample()
  for (const kind of ['Issue', 'PullRequest', 'DraftIssue']) {
    const item = p.items.find((i) => i.kind === kind)!
    const render = () => renderWorkspace(p, [{...itemEntry([], item.id), item}])
    const html = render()
    expect(html.match(/aria-label="AI summary"/g)).toHaveLength(1)
    expect(html).toContain('Local extract')
    expect(html).toContain('>Set up AI summaries<')
    expect(html).toContain('>Collapse summary<')
    expect(html).toContain('</section><article class="detail-post">')
    item.body = '  \n'
    const blank = render()
    expect(blank).toContain('>Description<')
    expect(blank).not.toContain('AI summary')
  }
})

test('The offline extract skips repeated titles, comments, deleted text and code', () => {
  const body = [
    '## Goal',
    'Offline edits.',
    '<!-- private -->',
    '    hiddenCode()',
    '## Checks',
    '- [ ] Keep **all** unsent edits.',
    '- [ ] Keep all unsent edits.',
    '- [ ] ~~Discard.~~ Retry on reconnect.',
    '- [ ] Other.',
  ].join('\n\n')
  expect(descriptionExtract('Offline edits', body)).toBe('Keep all unsent edits. Retry on reconnect.')
  expect(descriptionExtract('同步', '同步。保留草稿。联网后重试。其他。')).toBe('保留草稿。 联网后重试。')
  expect(descriptionExtract('Title', '## Heading only')).toBe('Heading only')
  expect(descriptionExtract('Title', '    code only')).toBe('Title')
  const prefix = 'x'.repeat(278)
  expect(descriptionExtract('Title', prefix + '🌍 extra')).toBe(prefix + '…')
})

test('Delete chat is available for an existing conversation and hidden on an empty chat', () => {
  const p = sample()
  const panels: Panel[] = [{kind: 'ai', id: 'ai:'}]
  const session = spyOn(settings, 'aiSession').mockReturnValue({
    baseURL: 'https://example.org',
    model: 'example',
    tools: false,
    keepChat: true,
    hasKey: false,
  })
  const read = spyOn(project, 'stored').mockReturnValue([])
  const menu = spyOn(ui, 'Menu')
  const canDelete = () => {
    const actions = menu.mock.calls
      .map(([props]) => props)
      .reverse()
      .find((m) => m.label === 'Chat options')
    expect(actions).toBeDefined()
    return actions!.items.some(
      (item) => item && item !== 'divider' && item.label === 'Delete chat' && item.danger,
    )
  }
  try {
    const empty = renderWorkspace(p, panels)
    expect(empty).toContain('>Chat options<')
    expect(canDelete()).toBeFalse()
    const chat = {id: 't', title: 'Compare the two views', updatedAt: Date.now()}
    read.mockReturnValueOnce([chat])
    const existing = renderWorkspace(p, panels)
    expect(existing).toContain(chat.title)
    expect(canDelete()).toBeTrue()
    read.mockReturnValueOnce([chat])
    const history = renderWorkspace(p, [{kind: 'ai', id: 'ai:', history: true}])
    expect(history).toContain('aria-label="Search chats"')
    expect(history).toContain('>Today<')
    expect(history).toContain(chat.title)
    expect(history.match(/>Delete chat</g)).toHaveLength(1)
    expect(canDelete()).toBeFalse()
  } finally {
    menu.mockRestore()
    session.mockRestore()
    read.mockRestore()
  }
})

test('Project chat floats until expanded, with one bottom toolbar and three suggestions after the prompt', () => {
  const p = sample()
  const session = spyOn(settings, 'aiSession').mockReturnValue({
    baseURL: 'https://example.org',
    model: 'example',
    tools: false,
    keepChat: false,
    hasKey: false,
  })
  try {
    const entry = {kind: 'ai' as const, id: 'ai:'}
    const compact = renderWorkspace(p, [entry])
    expect(compact).toContain('data-floating="true"')
    expect(compact).toContain('aria-modal="false"')
    expect(compact).not.toContain('inert=""')
    expect(compact.match(/aria-label="AI chats"/g)).toHaveLength(1)
    expect(compact).toContain('>Attach text file<')
    expect(compact).toContain('>Chat history<')
    expect(compact).toContain('aria-label="New chat"')
    expect(compact.indexOf('class="aiComposer"')).toBeLessThan(
      compact.indexOf('class="aiSkills aiSuggestions"'),
    )
    expect(compact.match(/class="aiSuggestionHint /g)).toHaveLength(3)
    const expanded = renderWorkspace(p, [{...entry, expanded: true}])
    expect(expanded).toContain('inert=""')
    expect(expanded).toContain('aria-modal="true"')
    expect(expanded).toContain('Restore chat size')
    expect(expanded).not.toContain('data-floating')
    expect(expanded.match(/aria-label="AI chats"/g)).toHaveLength(1)
    const item = p.items[0]
    const nested = renderWorkspace(p, [
      {...itemEntry([], item.id), item},
      {...entry, itemId: item.id},
    ])
    expect(nested).not.toContain('data-floating')
    expect(nested).toContain('Back to #' + item.number)
    expect(nested).toContain('Include description')
    expect(nested).not.toContain('type="checkbox" checked=""')
  } finally {
    session.mockRestore()
  }
})

test('Item suggestions honor the model tools setting and project access independently', () => {
  const p = sample()
  const itemId = p.items[0].id
  const session = spyOn(settings, 'aiSession')
  function render(canUpdate: boolean, tools: boolean) {
    session.mockReturnValue({
      baseURL: 'https://example.org',
      model: 'example',
      tools,
      keepChat: false,
      hasKey: false,
    })
    return renderWorkspace({...p, canUpdate}, [{kind: 'ai', id: 'ai:' + itemId, itemId}])
  }
  try {
    const viewer = render(false, true)
    expect(viewer).toContain('Summarize')
    expect(viewer).not.toContain('Draft comment')
    expect(viewer).not.toContain('Break down work')
    const writer = render(true, false)
    expect(writer).toContain('Draft comment')
    expect(writer).not.toContain('Break down work')
    expect(render(true, true)).toContain('Break down work')
  } finally {
    session.mockRestore()
  }
})

test('Following a chat citation keeps the original editor below the chat', () => {
  const original = itemEntry([], 'item-102')
  const chat = {kind: 'ai' as const, id: 'ai:item-102', itemId: original.itemId}
  const citation = itemEntry([original, chat], original.itemId)
  expect(citation.itemId).toBe(original.itemId)
  expect(citation.id).not.toBe(original.id)
  const next = itemEntry([citation, original, chat], original.itemId)
  expect(new Set([original.id, citation.id, next.id]).size).toBe(3)
  expect(itemEntry([citation, chat, original], original.itemId)).toBe(original)
  const review = itemEntry([original, chat], original.itemId, 'Proposed comment')
  expect(review.id).toBe(original.id)
  expect(review.comment?.text).toBe('Proposed comment')
})

test('Only the front panel is interactive and navigating back needs no panel switcher', () => {
  const p = sample()
  const item = p.items[0]
  const panels: ReturnType<typeof useDesk>['panels'] = [
    {kind: 'ai', id: 'ai:'},
    {...itemEntry([], item.id), item},
    {kind: 'ai', id: 'ai:' + item.id, itemId: item.id},
  ]
  panels.push({...itemEntry(panels, item.id), item})
  const html = renderWorkspace(p, panels)
  const layers = html.split('<div class="item-shade"').slice(1)
  expect(layers).toHaveLength(4)
  expect(layers.map((layer) => layer.startsWith(' inert'))).toEqual([true, true, true, false])
  const dialogs = layers.map((layer) => layer.match(/<aside[^>]+role="dialog"[^>]*>/)?.[0])
  expect(dialogs.map((tag) => tag?.includes('aria-modal="true"'))).toEqual([false, false, false, true])
  expect(dialogs[0]).toContain('aria-label="Ask AI"')
  expect(dialogs[1]).toContain('#' + item.number)
  expect(dialogs[2]).toContain('aria-label="Ask AI"')
  expect(dialogs[3]).toContain('#' + item.number)
  expect(layers[3]).toContain('Back to Ask AI')
  expect(html).not.toMatch(/Open panels|Previous panels|panel-edge|Switch to draft|Switch to chat/)
  expect(layers[2]).toContain('Expand chat')
  expect(layers[1]).toContain('Expand item')
})
