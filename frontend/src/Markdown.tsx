import {
  Fragment,
  memo,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import {flushSync} from 'react-dom'
import {ActionBar, SegmentedControl, Textarea} from '@primer/react'
import {
  BoldIcon,
  CodeIcon,
  HeadingIcon,
  ItalicIcon,
  LinkIcon,
  ListOrderedIcon,
  ListUnorderedIcon,
  QuoteIcon,
  TasklistIcon,
} from '@primer/octicons-react'
import ReactMarkdown, {type Components} from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type {itemReferences} from './aiReferences'
import {useDesk} from './desk'
import {WebLink} from './ui'
import {formatMarkdown, type Format} from './markdownFormat'
import './markdown.css'

function httpsLink(href?: string) {
  if (!href || !/^https:\/\//i.test(href)) return
  try {
    const url = new URL(href)
    if (!url.username && !url.password) return url.href
  } catch {
    return
  }
}

function ItemReference({id, children}: {id: string; children: ReactNode}) {
  const {p, openItem, panels} = useDesk()
  const top = panels.at(-1)
  const item = p.items.find((i) => i.id === id)
  if (!item) return <>{children}</>
  return (
    <a
      href={httpsLink(item.url) ?? '#' + item.number}
      data-peek={item.id}
      aria-keyshortcuts="Space Enter"
      aria-label={'#' + item.number + ': ' + item.title}
      aria-expanded={top?.kind === 'item' && top.itemId === id}
      aria-haspopup="dialog"
      onClick={(e) => {
        e.preventDefault()
        openItem(item)
      }}
    >
      {children}
    </a>
  )
}

const markdownComponents: Components = {
  img: ({alt}) => <>{alt}</>,
  a: ({node, children, href}) => {
    const id = node?.properties.dataItemId
    if (typeof id === 'string') return <ItemReference id={id}>{children}</ItemReference>
    const url = httpsLink(href)
    return url ? <WebLink href={url}>{children}</WebLink> : <>{children}</>
  },
}

export const Markdown = memo(function Markdown({
  children,
  references,
}: {
  children: string
  references?: ReturnType<typeof itemReferences>
}) {
  return (
    <div className="pp-markdown">
      <ReactMarkdown
        remarkPlugins={references ? [remarkGfm, references.plugin] : [remarkGfm]}
        skipHtml
        components={markdownComponents}
      >
        {children}
      </ReactMarkdown>
    </div>
  )
})

const formats: [Format, string, typeof BoldIcon, string?][] = [
  ['heading', 'Heading', HeadingIcon],
  ['bold', 'Bold', BoldIcon, 'Mod+b'],
  ['italic', 'Italic', ItalicIcon, 'Mod+i'],
  ['quote', 'Quote', QuoteIcon],
  ['code', 'Code', CodeIcon, 'Mod+e'],
  ['link', 'Link', LinkIcon, 'Mod+k'],
  ['bullet', 'Bulleted list', ListUnorderedIcon, 'Mod+Shift+8'],
  ['numbered', 'Numbered list', ListOrderedIcon, 'Mod+Shift+7'],
  ['task', 'Task list', TasklistIcon, 'Mod+Shift+9'],
]

export function MarkdownEditor({
  label,
  value,
  change,
  rows = 8,
  autoFocus,
  disabled,
  readOnly,
}: {
  label: string
  value: string
  change: (text: string) => void
  rows?: number
  autoFocus?: boolean
  disabled?: boolean
  readOnly?: boolean
}) {
  const id = useId()
  const input = useRef<HTMLTextAreaElement>(null)
  const [preview, setPreview] = useState(false)
  const canFormat = !preview && !disabled && !readOnly
  function apply(format: Format) {
    const field = input.current
    if (!field || !canFormat) return
    const {selectionStart, selectionEnd, selectionDirection, scrollTop} = field
    const next = formatMarkdown(field.value, selectionStart, selectionEnd, format)
    flushSync(() => change(next.value))
    field.focus({preventScroll: true})
    field.setSelectionRange(next.start, next.end, selectionDirection)
    field.scrollTop = scrollTop
  }
  function shortcut(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      !canFormat ||
      e.defaultPrevented ||
      e.nativeEvent.isComposing ||
      e.altKey ||
      !(e.ctrlKey || e.metaKey)
    )
      return
    const key = e.code.startsWith('Digit') ? e.code.slice(5) : e.key.toLowerCase()
    const tool = formats.find(([, , , hint]) => hint === (e.shiftKey ? 'Mod+Shift+' : 'Mod+') + key)
    if (!tool) return
    e.preventDefault()
    if (!e.repeat) apply(tool[0])
  }
  return (
    <div className="pp-editor">
      <div className="pp-row">
        <label htmlFor={id}>{label}</label>
        <SegmentedControl size="small" aria-label={label + ' mode'} onChange={(i) => setPreview(i === 1)}>
          <SegmentedControl.Button selected={!preview}>Write</SegmentedControl.Button>
          <SegmentedControl.Button selected={preview}>Preview</SegmentedControl.Button>
        </SegmentedControl>
        {!preview && !readOnly && (
          <ActionBar aria-label={label + ' formatting'} className="pp-format" size="small" flush gap="none">
            {formats.map(([format, name, icon, hint]) => (
              <Fragment key={format}>
                {(format === 'quote' || format === 'bullet') && <ActionBar.Divider />}
                <ActionBar.IconButton
                  type="button"
                  aria-label={name}
                  icon={icon}
                  keybindingHint={hint}
                  disabled={disabled}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => apply(format)}
                />
              </Fragment>
            ))}
          </ActionBar>
        )}
      </div>
      <div hidden={preview}>
        <Textarea
          block
          id={id}
          ref={input}
          value={value}
          onChange={(e) => change(e.target.value)}
          rows={rows}
          resize="vertical"
          autoFocus={autoFocus}
          disabled={disabled}
          readOnly={readOnly}
          onKeyDown={shortcut}
          placeholder="Write in Markdown"
        />
      </div>
      {preview && (
        <div className="pp-preview">
          <Markdown>{value || 'Nothing to preview.'}</Markdown>
        </div>
      )}
    </div>
  )
}
