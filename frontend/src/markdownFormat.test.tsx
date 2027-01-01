import {expect, test} from 'bun:test'
import {renderToStaticMarkup} from 'react-dom/server'
import {formatMarkdown, type Format} from './markdownFormat'
import {Markdown, MarkdownEditor} from './Markdown'

function toggle(format: Format, value: string, start = 0, end = value.length) {
  const next = formatMarkdown(value, start, end, format)
  expect(formatMarkdown(next.value, next.start, next.end, format)).toEqual({value, start, end})
  return next
}

test('Inline formats preserve Unicode selection and toggle full markup or an empty caret', () => {
  expect(toggle('bold', 'a 🚀测试 b', 2, 6)).toEqual({value: 'a **🚀测试** b', start: 4, end: 8})
  expect(toggle('italic', 'abcd', 2, 2)).toEqual({value: 'ab__cd', start: 3, end: 3})
  expect(formatMarkdown('**abc**', 0, 7, 'bold')).toEqual({value: 'abc', start: 0, end: 3})
  expect(formatMarkdown(' abc ', 0, 5, 'italic').value).toBe(' _abc_ ')
})

test('Headings, quotes and lists edit whole lines without leaking across selection boundaries', () => {
  expect(toggle('heading', 'before\ntitle', 9, 9)).toEqual({value: 'before\n### title', start: 13, end: 13})
  expect(toggle('quote', 'one\ntwo\nthree', 1, 8).value).toBe('> one\n> two\nthree')
  expect(toggle('numbered', 'one\n\ntwo').value).toBe('1. one\n\n2. two')
  expect(toggle('bullet', '  item').value).toBe('  - item')
  expect(toggle('task', '', 0, 0)).toEqual({value: '- [ ] ', start: 6, end: 6})
  expect(formatMarkdown('1. a\n2. b', 0, 9, 'task').value).toBe('- [ ] a\n- [ ] b')
})

test('Code fences keep indentation and accommodate embedded backticks', () => {
  expect(toggle('code', 'a`b').value).toBe('``a`b``')
  const text = '  first\n  ```\n  last'
  expect(toggle('code', text).value).toBe('````\n' + text + '\n````')
  expect(formatMarkdown('abc\ndef', 1, 5, 'code').value).toBe('```\nabc\ndef\n```')
})

test('Links select the missing part and toggle back to the original text', () => {
  const next = toggle('link', 'Read this', 5, 9)
  expect(next.value).toBe('Read [this](https://)')
  expect(next.value.slice(next.start, next.end)).toBe('https://')
  expect(toggle('link', 'https://example.org')).toEqual({value: '[](https://example.org)', start: 1, end: 1})
  expect(toggle('link', '')).toEqual({value: '[]()', start: 1, end: 1})
})

test('Editor renders a labelled toolbar with non-submit actions and respects read-only and disabled states', () => {
  const editor = (props = {}) =>
    renderToStaticMarkup(<MarkdownEditor label="Description" value="abc" change={() => {}} {...props} />)
  const html = editor()
  expect(html).toContain('role="toolbar"')
  expect(html).toContain('aria-label="Description formatting"')
  expect(html).not.toContain('type="submit"')
  expect(editor({readOnly: true})).not.toContain('role="toolbar"')
  expect(editor({disabled: true}).match(/aria-disabled="true"/g)).toHaveLength(9)
})

test('Markdown renders GFM and HTTPS links without loading images or executing embedded HTML', () => {
  const source =
    '~~done~~ [link](https://example.com) ![image](https://example.com/img) [unsafe](http://example.com) <script>x</script>'
  const html = renderToStaticMarkup(<Markdown>{source}</Markdown>)
  expect(html).toContain('<del>done</del>')
  expect(html).toContain('target="_blank" rel="noreferrer"')
  expect(html).not.toMatch(/<img|<script|http:\/\//)
})
