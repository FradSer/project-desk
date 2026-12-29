const markers = {
  heading: /^#{1,6} /,
  quote: /^> ?/,
  bullet: /^[-*+] (?!\[[ xX]\] )/,
  numbered: /^\d+[.)] /,
  task: /^[-*+] \[[ xX]\] /,
}
export type Format = keyof typeof markers | 'bold' | 'italic' | 'code' | 'link'

function lineBounds(value: string, start: number, end: number) {
  const from = value.slice(0, start).lastIndexOf('\n') + 1
  const after = value.indexOf('\n', end > start && value[end - 1] === '\n' ? end - 1 : end)
  return [from, after < 0 ? value.length : after]
}

// Textarea selection offsets are UTF-16 indices, like String.slice.
export function formatMarkdown(value: string, start: number, end: number, format: Format) {
  function replace(from: number, to: number, text: string, a = 0, b = text.length) {
    return {value: value.slice(0, from) + text + value.slice(to), start: from + a, end: from + b}
  }
  if (
    format === 'heading' ||
    format === 'quote' ||
    format === 'bullet' ||
    format === 'numbered' ||
    format === 'task'
  ) {
    const [from, to] = lineBounds(value, start, end)
    const lines = value.slice(from, to).split('\n')
    const marker = markers[format]
    const nonblank = lines.filter((line) => line.trim())
    const remove = nonblank.length > 0 && nonblank.every((line) => marker.test(line.trimStart()))
    let number = 0
    const result = lines.map((line) => {
      if (lines.length > 1 && !line.trim()) return line
      const body = line.trimStart(),
        indent = line.slice(0, line.length - body.length)
      if (remove) return indent + body.replace(marker, '')
      if (format === 'quote') return marker.test(body) ? line : indent + '> ' + body
      if (format === 'heading') return marker.test(body) ? line : indent + '### ' + body
      const prefix = format === 'numbered' ? ++number + '. ' : format === 'task' ? '- [ ] ' : '- '
      if (format !== 'numbered' && marker.test(body)) return line
      return indent + prefix + body.replace(/^([-*+] (?:\[[ xX]\] )?|\d+[.)] )/, '')
    })
    const text = result.join('\n')
    const a = Math.max(0, start - from + result[0].length - lines[0].length)
    return replace(from, to, text, a, Math.max(a, end - to + text.length))
  }

  if (format === 'code' && value.slice(start, end).includes('\n')) {
    ;[start, end] = lineBounds(value, start, end)
  }
  let text = value.slice(start, end)
  if (format !== 'code' && text.trim()) {
    start += text.length - text.trimStart().length
    end -= text.length - text.trimEnd().length
    text = text.trim()
  }
  const before = value.slice(0, start),
    after = value.slice(end)
  if (format === 'link') {
    const link = text.match(/^\[([^\]\n]*)\]\(([^)\n]*)\)$/)
    if (link) return replace(start, end, link[1] || link[2])
    const label = before.match(/\[([^\]\n]*)\]\($/)
    if (label && after.startsWith(')')) return replace(start - label[0].length, end + 1, label[1] || text)
    const url = after.match(/^\]\(([^)\n]*)\)/)
    if (before.endsWith('[') && url) return replace(start - 1, end + url[0].length, text || url[1])
    if (/^https:\/\/\S+$/i.test(text)) return replace(start, end, '[](' + text + ')', 1, 1)
    if (!text) return replace(start, end, '[]()', 1, 1)
    const prefix = '[' + text + '](',
      placeholder = 'https://'
    return replace(start, end, prefix + placeholder + ')', prefix.length, prefix.length + placeholder.length)
  }

  let left = format === 'bold' ? '**' : '_',
    right = left
  if (format === 'code') {
    const wrapped = text.match(/^(`{3,})\n([\s\S]*?)\n\1$|^(`+)([^`\n]+)\3$/)
    if (wrapped) return replace(start, end, wrapped[2] ?? wrapped[4])
    const block = text.includes('\n')
    let width = block ? 3 : 1
    for (const run of text.matchAll(/`+/g)) width = Math.max(width, run[0].length + 1)
    const ticks = '`'.repeat(width)
    const pad = block ? '\n' : /^`|`$/.test(text) ? ' ' : ''
    left = ticks + pad
    right = pad + ticks
  }
  if (before.endsWith(left) && after.startsWith(right))
    return replace(start - left.length, end + right.length, text)
  if (
    format !== 'code' &&
    text.length >= left.length + right.length &&
    text.startsWith(left) &&
    text.endsWith(right)
  ) {
    return replace(start, end, text.slice(left.length, -right.length))
  }
  return replace(start, end, left + text + right, left.length, left.length + text.length)
}
