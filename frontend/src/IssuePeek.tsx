import {useEffectEvent, useLayoutEffect, useMemo, useRef, useState} from 'react'
import {Button} from '@primer/react'
import {ArrowRightIcon, CommentAiIcon} from '@primer/octicons-react'
import {aiSession} from './aiSettings'
import {itemQuote} from './aiThreads'
import {useDesk} from './desk'
import {Face, ItemIcon, Pill} from './ui'
import {descriptionExtract} from './ItemSummary'
import './issue-peek.css'

const target = (el: EventTarget | null) =>
  el instanceof Element ? el.closest<HTMLElement>('[data-peek]') : null
const editor = 'input, textarea, select, [contenteditable=true], [role=menu], [role=menuitem]'

function placePreview(popup: HTMLDivElement, anchor: HTMLElement) {
  const r = anchor.getBoundingClientRect()
  const inset = 10
  const panel = (
    anchor.closest('.aiPanel[data-expanded=false], .card') ?? anchor.closest('.aiTranscript')
  )?.getBoundingClientRect()
  const left = panel?.left ?? r.left
  const right = panel?.right ?? r.right
  const available = Math.max(left, innerWidth - right) - 2 * inset
  popup.style.width = available >= 260 && available < 332 ? available + 'px' : ''
  popup.style.maxHeight = ''
  // Container queries can make the item panel the fixed positioning origin.
  popup.style.left = popup.style.top = '0px'
  const {width, left: originX, top: originY} = popup.getBoundingClientRect()
  const beside =
    left >= width + inset * 2
      ? left - width - inset
      : right + width + inset * 2 <= innerWidth
        ? right + inset
        : null
  const limit = (v: number, max: number) => Math.max(inset, Math.min(v, max - inset))
  const x = beside ?? r.left - 16
  if (beside === null) popup.style.maxHeight = Math.max(r.top, innerHeight - r.bottom) - inset * 2 + 'px'
  const y =
    beside !== null
      ? r.top - 34
      : r.top >= innerHeight - r.bottom
        ? r.top - popup.offsetHeight - inset
        : r.bottom + inset
  popup.style.left = limit(x, innerWidth - width) - originX + 'px'
  popup.style.top = limit(y, innerHeight - popup.offsetHeight) - originY + 'px'
}

// Mounted once inside the front panel so Tab and Escape stay in its focus scope.
export function IssuePeek({allowQuote}: {allowQuote: boolean}) {
  const {p, panels, view, modal, picker, details, openItem, openAI, canAskItem} = useDesk()
  const top = panels.at(-1)
  const box = useRef<HTMLDivElement>(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const item =
    anchor && p.items.find((i) => i.id === anchor.dataset.peek && i.kind !== 'Redacted' && !i.archived)
  const chat = top?.kind === 'ai' && !top.history && !!aiSession()
  const quote = allowQuote && !!item && canAskItem(item)
  const notes = item && p.fields.find((f) => f.name === 'Notes' && f.type === 'TEXT')
  const note = notes && item.values[notes.id]
  const context = useMemo(() => {
    if (typeof note === 'string' && note.trim()) return note.trim()
    return item?.body && descriptionExtract(item.title, item.body)
  }, [note, item?.title, item?.body])

  function open() {
    if (!item || !anchor) return
    anchor.focus({preventScroll: true})
    setAnchor(null)
    openItem(item)
  }

  function addQuote() {
    if (!item || !quote) return
    anchor?.focus({preventScroll: true})
    setAnchor(null)
    openAI(itemQuote(item))
  }

  const handleKey = useEffectEvent((e: KeyboardEvent) => {
    const popup = box.current
    if (!popup || !anchor) return false
    const el = e.target as Element
    if (e.key === 'Escape') {
      if (popup.contains(el)) anchor.focus({preventScroll: true})
      setAnchor(null)
    } else if (
      (e.metaKey || e.ctrlKey) &&
      !e.altKey &&
      !e.shiftKey &&
      e.key.toLowerCase() === 'j' &&
      ((!el.closest?.(editor) && !window.getSelection()?.toString().trim()) ||
        el.matches?.('.aiComposer textarea'))
    ) {
      if (!e.repeat && quote) addQuote()
    } else if (
      e.key === 'Enter' &&
      !e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.shiftKey &&
      // Hover leaves focus in the composer. Honor Open before it can send the draft.
      (el === anchor || el === document.body || el.matches?.('.aiComposer > textarea'))
    ) {
      if (!e.repeat) open()
    } else if (e.key === 'Tab' && el === anchor && !e.shiftKey) {
      popup.querySelector('button')?.focus({preventScroll: true})
    } else if (e.key === 'Tab' && popup.contains(el)) {
      const actions = popup.querySelectorAll('button')
      if (e.shiftKey ? el !== actions[0] : el !== actions[actions.length - 1]) return false
      anchor.focus({preventScroll: true})
      setAnchor(null)
      if (!e.shiftKey) return false
    } else return false
    return true
  })

  useLayoutEffect(() => {
    if (modal || picker || details) return
    const controller = new AbortController()
    const {signal} = controller
    let timer = 0
    let over: HTMLElement | null = null
    function reset() {
      over = null
      clearTimeout(timer)
      setAnchor(null)
    }
    function show(next: HTMLElement) {
      clearTimeout(timer)
      if (next.isConnected && !next.closest('[inert]')) setAnchor(next)
    }
    // Only deliberate movement opens a preview. Restoring focus, scrolling or
    // revealing an underlying chat after Escape must not pop it open again.
    function move(e: PointerEvent) {
      if (e.pointerType === 'touch' || e.buttons) return
      if (e.target instanceof Node && box.current?.contains(e.target)) {
        clearTimeout(timer)
        return
      }
      const el = target(e.target)
      if (!el || el === over || el.hasAttribute('data-peek-button')) return
      over = el
      clearTimeout(timer)
      timer = window.setTimeout(() => show(el), 240)
    }
    function leave(e: PointerEvent) {
      const el = target(e.target) || (box.current?.contains(e.target as Node) ? box.current : null)
      if (!el || (e.relatedTarget instanceof Node && el.contains(e.relatedTarget))) return
      over = null
      clearTimeout(timer)
      if (!el.hasAttribute('data-peek-button') && !box.current?.contains(document.activeElement))
        timer = window.setTimeout(reset, 320)
    }
    function outside(e: Event) {
      if (box.current?.contains(e.target as Node)) return
      if (e.type !== 'scroll' && target(e.target)?.hasAttribute('data-peeking')) return
      reset()
    }
    function click(e: MouseEvent) {
      const el = target(e.target)
      if (!el?.hasAttribute('data-peek-button')) return
      if (el.hasAttribute('data-peeking')) reset()
      else show(el)
    }
    function shortcut(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing) return
      if (handleKey(e)) {
        e.preventDefault()
        e.stopPropagation()
        clearTimeout(timer)
        return
      }
      const el = e.target instanceof Element ? e.target : null
      if (e.key !== ' ' || e.altKey || e.shiftKey || e.metaKey || e.ctrlKey || el?.closest(editor)) return
      const next =
        target(el) ||
        ((el === document.body || !el) &&
          document.querySelector<HTMLElement>('.card:hover [data-peek-button]'))
      if (!next || next.closest('[inert]')) return
      e.preventDefault()
      if (e.repeat) return
      if (next.hasAttribute('data-peeking')) reset()
      else show(next)
    }
    document.addEventListener('pointermove', move, {signal})
    document.addEventListener('pointerout', leave, {signal})
    document.addEventListener('focusin', outside, {signal})
    document.addEventListener('pointerdown', outside, {signal, capture: true})
    document.addEventListener('click', click, {signal})
    document.addEventListener('keydown', shortcut, {signal, capture: true})
    document.addEventListener('scroll', outside, {signal, capture: true})
    document.addEventListener('dragstart', reset, {signal})
    window.addEventListener('resize', reset, {signal})
    window.addEventListener('blur', reset, {signal})
    return () => {
      controller.abort()
      reset()
    }
  }, [top?.id, top?.expanded, view.id, modal, picker, details])

  useLayoutEffect(() => {
    const popup = box.current
    if (!anchor) return
    if (!popup || !anchor.isConnected || anchor.closest('[inert]')) return setAnchor(null)
    placePreview(popup, anchor)
    if (anchor.hasAttribute('data-peek-button')) anchor.setAttribute('aria-expanded', 'true')
    anchor.dataset.peeking = ''
    anchor.setAttribute('aria-describedby', 'issue-peek-info')
    return () => {
      if (anchor.hasAttribute('data-peek-button')) anchor.setAttribute('aria-expanded', 'false')
      delete anchor.dataset.peeking
      anchor.removeAttribute('aria-describedby')
    }
  }, [anchor, item, quote])

  if (!item || !anchor) return null
  const option = (name: string) => {
    const f = p.fields.find((f) => f.name === name && f.type === 'SINGLE_SELECT')
    return f?.options?.find((o) => o.id === item.values[f.id])
  }
  const status = option('Status')
  const priority = option('Priority')
  const ref = item.number ? '#' + item.number : ''
  return (
    <div className="issuePeek" role="group" aria-label={'Preview ' + (ref || 'draft')} ref={box}>
      <div className="peekBody" id="issue-peek-info">
        <div className="peekRepo">
          <ItemIcon item={item} />
          <span className="truncate">{item.repo?.nameWithOwner ?? 'Draft'}</span>
          {ref}
        </div>
        <h3>{item.title}</h3>
        {context && context !== item.title && <p>{context}</p>}
        <div className="peekMeta">
          {status && <Pill option={status} />}
          {priority && <Pill option={priority} />}
          <span className="grow" />
          {item.assignees.length ? (
            <>
              <Face who={item.assignees[0]} size={18} />
              <span className="truncate">{item.assignees[0].login}</span>
              {item.assignees.length > 1 && '+' + (item.assignees.length - 1)}
            </>
          ) : (
            'Unassigned'
          )}
        </div>
      </div>
      <div className="peekActions">
        {quote && (
          <Button
            leadingVisual={CommentAiIcon}
            variant="invisible"
            size="small"
            aria-keyshortcuts="Meta+J Control+J"
            onClick={addQuote}
          >
            {chat ? 'Quote in chat' : 'Ask AI'} <kbd>⌘ J</kbd>
          </Button>
        )}
        <Button leadingVisual={ArrowRightIcon} variant="invisible" size="small" onClick={open}>
          Open {ref} <kbd>↵</kbd>
        </Button>
      </div>
    </div>
  )
}
