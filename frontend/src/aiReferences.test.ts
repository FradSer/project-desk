import {expect, test} from 'bun:test'
import {mentionedItems} from './aiReferences'
import {sample} from './demo'

test('AI citations follow the order of the answer and resolve visible link labels only once', () => {
  const [issue, other, , pr] = sample().items
  const answer =
    '先看**#105**，再看 [OrbitLab/orbit-desktop#102](https://example.org/#103)。\n\n- #105 and #102'
  expect(mentionedItems(answer, [issue, other, pr, issue])).toEqual([pr, issue])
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
  const [a, b, c] = sample().items
  a.kind = 'Redacted'
  b.archived = true
  c.kind = 'DraftIssue'
  expect(mentionedItems('#102 #103 #104 #105', [a, b, c])).toEqual([])
})
