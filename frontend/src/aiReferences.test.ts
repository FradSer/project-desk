import {expect, test} from 'bun:test'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {itemReferences, mentionedItems} from './aiReferences'
import {sample} from './demo'
import {DeskContext, type useDesk} from './desk'
import {Markdown} from './Markdown'

function renderAnswer(text: string, p = sample()) {
  const value = {p, panels: [{kind: 'item', itemId: p.items[0].id}]} as ReturnType<typeof useDesk>
  return renderToStaticMarkup(
    createElement(
      DeskContext.Provider,
      {value},
      createElement(Markdown, {children: text, references: itemReferences(p.items)}),
    ),
  )
}

test('AI Markdown opens plain references in the stack and keeps explicit GitHub URLs intact', () => {
  const html = renderAnswer(
    [
      '| Issue | Follow-up |',
      '| --- | --- |',
      '| **#102** | orbit-desktop#103 |',
      '',
      '- [Docs PR][pr]',
      '- https://github.com/OrbitLab/orbit-web/issues/104',
      '- [Website](https://example.com/help)',
      '',
      '[pr]: https://github.com/OrbitLab/orbit-docs/pull/105/files?diff=split',
    ].join('\n'),
  )
  expect(html).toContain('<table>')
  expect(html.match(/aria-haspopup="dialog"/g)).toHaveLength(4)
  expect(html.match(/data-peek=/g)).toHaveLength(2)
  expect(html).toContain('data-peek="' + sample().items[0].id + '" aria-keyshortcuts="Space Enter"')
  expect(html).toMatch(/<strong><a href="#102"[^>]+aria-expanded="true"[^>]*>#102<\/a><\/strong>/)
  expect(html).toContain(
    'href="https://github.com/OrbitLab/orbit-docs/pull/105/files?diff=split" aria-haspopup="dialog">Docs PR</a>',
  )
  expect(html).toContain('href="https://github.com/OrbitLab/orbit-web/issues/104" aria-haspopup="dialog"')
  expect(html.match(/aria-expanded=/g)).toHaveLength(2)
  expect(html).toContain('href="https://example.com/help" target="_blank" rel="noreferrer"')
})

test('AI Markdown leaves ambiguous numbers, code, mismatched targets and non-project links alone', () => {
  const p = sample()
  p.items[2].number = 102
  const html = renderAnswer(
    [
      '#102 and `#103` and #99999',
      '[#103](https://github.com/other/project/issues/103)',
      '[#104](https://github.com/orbitlab/orbit-desktop/issues/103)',
      '[#105](https://example.org/#105)',
      '[unsafe](javascript:alert) [blocked](http://github.com/orbitlab/orbit-desktop/issues/103)',
      '~~~md',
      '#103',
      '~~~',
    ].join('\n'),
    p,
  )
  expect(html).not.toContain('aria-expanded')
  expect(html).not.toContain('data-peek')
  expect(html).not.toMatch(/href="#\d+/)
  expect(html).toContain('href="https://github.com/other/project/issues/103"')
  expect(html).toContain('href="https://github.com/orbitlab/orbit-desktop/issues/103"')
  expect(html).not.toMatch(/javascript:|http:\/\//)
  expect(html).toContain('href="https://example.org/#105"')
  expect(html).toContain('<code>#103</code>')
  expect(renderAnswer('orbit-web#102 or OrbitLab/orbit-desktop#102', p).match(/aria-haspopup/g)).toHaveLength(
    2,
  )
})

test('GitHub PR files, review threads, blobs and comment links never fall back to a plain item', () => {
  for (const path of [
    'pull/105',
    'pull/105/files?diff=split&w=1#diff-a4fR20-R28',
    'pull/105/changes#discussion_r31',
    'pull/105/commits/abcdef#diff-a4fL20',
    'pull/105#issuecomment-567',
    'blob/main/docs/setup%20guide.md#L4-L8',
    'commit/abc123#diff-123R9',
  ]) {
    const url = 'https://github.com/OrbitLab/orbit-docs/' + path
    const html = renderAnswer('[**#105**](' + url + ')')
    expect(html).toContain('href="' + url.replace('&', '&amp;') + '" aria-haspopup="dialog"')
    expect(html).not.toMatch(/data-peek|aria-expanded|target="_blank"/)
  }
})

test('AI citations follow the order of the answer and resolve visible link labels only once', () => {
  const [issue, other, , pr] = sample().items
  const answer =
    '先看**#105**，再看 [OrbitLab/orbit-desktop#102](https://example.org/#103)。\n\n- #105 and #102'
  expect(mentionedItems(answer, [issue, other, pr, issue])).toEqual([pr, issue])
})

test('The reference list counts the same clickable links in reading order, including titled and bare URLs', () => {
  const [a, b, c, pr] = sample().items
  const refs = itemReferences([a, b, c, pr])
  const text = [
    'See [the PR](https://github.com/OrbitLab/orbit-docs/pull/105), then #102.',
    'https://github.com/OrbitLab/orbit-web/issues/104',
    'Repeat #105 and ignore [#103](https://example.org).',
  ].join('\n\n')
  expect(refs.sources(text)).toEqual([pr, a, c])
  expect(refs.sources('[#103](https://github.com/OrbitLab/orbit-desktop/issues/102)')).toEqual([])
})

test('Inside an issue, short numbers refer to its repository and explicit cross-repo links still work', () => {
  const [a, b, c, pr] = sample().items
  c.number = b.number
  const refs = itemReferences([a, b, c, pr], a.repo!.nameWithOwner)
  expect(refs.sources('#103 and OrbitLab/orbit-web#103')).toEqual([b, c])
  expect(refs.sources('#105 then orbit-docs#105')).toEqual([pr])
  expect(refs.sources('#105')).toEqual([])
})

test('An isolated citation still resolves when only its digits are emphasized', () => {
  const [issue] = sample().items
  expect(mentionedItems('See #**102**', [issue])).toEqual([issue])
})

test('Shared numbers require an explicit matching repository, including across inline formatting', () => {
  const [a, , b] = sample().items
  b.number = a.number
  const items = [a, b]
  expect(mentionedItems('#102, other/repo#102, #999', items)).toEqual([])
  const answer = 'ORBITLAB/orbit-WEB#102 then **OrbitLab/orbit-desktop**#102, again #102'
  expect(mentionedItems(answer, items)).toEqual([b, a])
})

test('GitHub issue and pull request targets disambiguate visible numbers across repositories', () => {
  const [issue, , , pr] = sample().items
  pr.number = issue.number
  const link = '[**#102**](https://github.com/orbitlab/orbit-docs/pull/102/files?diff=split#discussion_r1)'
  const answer = [
    'https://example.org/#102 then ' + link,
    'then [#102][desktop] and #102',
    '',
    '[desktop]: https://github.com/OrbitLab/orbit-desktop/issues/102#issuecomment-123',
  ].join('\n')
  expect(mentionedItems(answer, [issue, pr])).toEqual([pr, issue])
  expect(mentionedItems(link, [issue])).toEqual([])
  expect(mentionedItems('**OrbitLab/orbit-docs**' + link, [issue, pr])).toEqual([pr])
  expect(mentionedItems('**OrbitLab/orbit-desktop**' + link, [issue, pr])).toEqual([])
})

test('GitHub links cannot redirect a mismatched or unshared citation to a local item', () => {
  const [a, b, , pr] = sample().items
  const answer = [
    '[#102](https://github.com/another/repo/issues/102)',
    '[#102](https://github.com/OrbitLab/orbit-desktop/issues/103)',
    '[other/repo#102](https://github.com/OrbitLab/orbit-desktop/issues/102)',
    '[#105](https://github.com/another/repo/pull/105)',
    '[#105](https://github.com/OrbitLab/orbit-docs/issues/105)',
    '[details](https://github.com/OrbitLab/orbit-desktop/issues/102)',
  ].join(' ')
  expect(mentionedItems(answer, [a, b, pr])).toEqual([])
  expect(mentionedItems(answer + ' then #103', [a, b, pr])).toEqual([b])
})

test('short repository references on board cards must identify exactly one shared item', () => {
  const [a, , b] = sample().items
  b.number = a.number
  expect(mentionedItems('orbit-web#102 then #102', [a, b])).toEqual([b])
  const other = {...a, id: 'other', repo: {...a.repo!, nameWithOwner: 'Other/org-repo'}}
  expect(mentionedItems('org-repo#102', [a, other])).toEqual([other])
  other.repo.nameWithOwner = 'Other/orbit-desktop'
  expect(mentionedItems('orbit-desktop#102', [a, other])).toEqual([])
  expect(
    mentionedItems('[orbit-desktop#102](https://github.com/Other/orbit-desktop/issues/102)', [a, other]),
  ).toEqual([other])
})

test('AI citations skip code, URLs, fragments and invalid number boundaries', () => {
  const items = sample().items.slice(0, 4)
  const answer = [
    '`#102` and `` #103 ``',
    '~~~md',
    'OrbitLab/orbit-web#104',
    '~~~',
    'https://example.org?q=#102 <https://example.org/#103> [source](#104)',
    '![#105](image.png) thing#102 #103abc ##104 #105/123 other/repo#105',
  ].join('\n')
  expect(mentionedItems(answer, items)).toEqual([])
})

test('AI citations never leave the supplied items or open drafts, archived or restricted content', () => {
  const p = sample()
  const [a, b, c] = p.items
  a.kind = 'Redacted'
  b.archived = true
  c.kind = 'DraftIssue'
  expect(mentionedItems('#102 #103 #104 #105', [a, b, c])).toEqual([])
  const refs = itemReferences([a, b, c], a.repo!.nameWithOwner)
  const answer = '#102 #103 OrbitLab/orbit-web#104'
  expect(refs.sources(answer)).toEqual([])
  expect(renderAnswer(answer, p)).not.toContain('data-peek')
  expect(refs.sources('[Restricted](https://github.com/OrbitLab/orbit-desktop/issues/102)')).toEqual([])
})
