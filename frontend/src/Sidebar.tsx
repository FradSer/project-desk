import {useEffectEvent, useLayoutEffect, useRef, type ReactNode} from 'react'
import {IconButton} from '@primer/react'
import {ArrowLeftIcon, ScreenFullIcon, ScreenNormalIcon, XIcon} from '@primer/octicons-react'
import {useDesk} from './desk'
import {floatingChat, type Panel} from './panels'
import './item-panel.css'

type Props = {
  entry: Panel
  label: string
  icon?: ReactNode
  header: ReactNode
  children: ReactNode
  close: () => void
  escape?: () => void
  backToChat?: () => void
}

export function Sidebar({entry, label, icon, header, children, close, escape = close, backToChat}: Props) {
  const {panels, modal, picker, togglePanelSize} = useDesk()
  const active = entry === panels.at(-1)
  const floating = floatingChat(panels)
  const interactive = active && !modal && !picker
  const name = entry.kind === 'ai' ? 'chat' : 'item'
  const expanded = !!entry.expanded
  const panel = useRef<HTMLElement>(null)
  const lastFocus = useRef<HTMLElement>(null)
  const pressedShade = useRef(false)

  useLayoutEffect(() => {
    const el = panel.current
    if (!interactive || !el || el.contains(document.activeElement)) return
    if (document.activeElement !== document.body && !document.activeElement?.closest('[inert]')) return
    const target = lastFocus.current
    if (target?.isConnected) target.focus({preventScroll: true})
    if (!el.contains(document.activeElement)) el.focus({preventScroll: true})
  })

  // Clicking non-interactive text can put focus on body. Only the front panel
  // listens, leaving menus, editors and input methods first refusal.
  const keyboard = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return
    const el = panel.current
    if (!el || (e.target !== document.body && !el.contains(e.target as Node))) return
    if (e.key === 'Escape') {
      e.preventDefault()
      if (!e.repeat) (backToChat ?? escape)()
    } else if (!floating && e.key === 'Tab') {
      keepTabInside(el, e)
    }
  })
  useLayoutEffect(() => {
    if (!interactive) return
    document.addEventListener('keydown', keyboard)
    return () => document.removeEventListener('keydown', keyboard)
  }, [interactive])

  const previous = active ? panels.at(-2) : undefined
  const destination =
    previous?.kind === 'ai'
      ? 'Ask AI'
      : previous?.item.number
        ? '#' + previous.item.number
        : previous && 'draft'
  const goBack = entry.kind === 'ai' ? (backToChat ?? escape) : close
  const backLabel = backToChat ? 'Back to chat' : destination && 'Back to ' + destination

  return (
    <div
      className="item-shade"
      inert={!active}
      data-floating={floating || undefined}
      onPointerDown={(e) => {
        pressedShade.current = e.target === e.currentTarget && e.button === 0
      }}
      onPointerUp={(e) => {
        if (e.target !== e.currentTarget) pressedShade.current = false
      }}
      onClick={(e) => {
        if (interactive && pressedShade.current && e.target === e.currentTarget) goBack()
        pressedShade.current = false
      }}
    >
      <aside
        ref={panel}
        className={entry.kind === 'ai' ? 'item-panel aiPanel' : 'item-panel'}
        data-expanded={expanded}
        role="dialog"
        aria-modal={active && !floating}
        aria-label={label}
        tabIndex={-1}
        onFocus={(e) => {
          if (e.currentTarget.contains(e.target)) lastFocus.current = e.target
        }}
      >
        <div className="detail-header">
          {backLabel ? (
            <IconButton
              className="panel-back"
              icon={ArrowLeftIcon}
              aria-label={backLabel}
              aria-keyshortcuts="Escape"
              size="small"
              variant="invisible"
              onClick={goBack}
            />
          ) : (
            icon
          )}
          {header}
          <IconButton
            aria-label={expanded ? 'Restore ' + name + ' size' : 'Expand ' + name}
            variant="invisible"
            icon={expanded ? ScreenNormalIcon : ScreenFullIcon}
            size="small"
            onClick={() => togglePanelSize(entry.id)}
          />
          <IconButton
            aria-label={'Close ' + name + ' panel'}
            variant="invisible"
            size="small"
            icon={XIcon}
            onClick={close}
          />
        </div>
        {children}
      </aside>
    </div>
  )
}

function keepTabInside(panel: HTMLElement, e: KeyboardEvent) {
  const focusable = Array.from(
    panel.querySelectorAll<HTMLElement>(
      'button:enabled, a[href], summary, input:enabled, textarea:enabled, select:enabled, [tabindex="0"]',
    ),
  ).filter((node) => node.tabIndex >= 0 && node.offsetParent)
  const first = focusable[0]
  const last = focusable.at(-1)
  if (e.target !== document.body && e.target !== panel && e.target !== (e.shiftKey ? first : last)) return
  e.preventDefault()
  const next = e.shiftKey ? last : first
  next?.focus()
}
