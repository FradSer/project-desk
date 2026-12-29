import {expect, test} from 'bun:test'
import {mentionedItems} from './aiReferences'
import {sample} from './demo'

test('AI citations follow the order of the answer and resolve visible link labels only once', () => {
  const [issue, other, , pr] = sample().items
  const answer =
    '先看**#105**，再看 [OrbitLab/orbit-desktop#102](https://example.org/#103)。\n\n- #105 and #102'
  expect(mentionedItems(answer, [issue, other, pr, issue])).toEqual([pr, issue])
})

test('Shared numbers require an explicit matching repository, including across inline formatting', () => {
  const [a, , b] = sample().items
  b.number = a.number
  const items = [a, b]
  expect(mentionedItems('#102, other/repo#102, #999', items)).toEqual([])
  const answer = 'ORBITLAB/orbit-WEB#102 then **OrbitLab/orbit-desktop**#102, again #102'
  expect(mentionedItems(answer, items)).toEqual([b, a])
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
