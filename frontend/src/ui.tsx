import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type ComponentPropsWithoutRef,
} from 'react'
import {createPortal} from 'react-dom'
import {
  ActionList,
  ActionMenu,
  Avatar,
  Button,
  Dialog,
  IconButton,
  IssueLabelToken,
  Label,
  NavList,
  Spinner,
} from '@primer/react'
import {
  AlertIcon,
  CheckIcon,
  CircleSlashIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  IssueClosedIcon,
  IssueDraftIcon,
  IssueOpenedIcon,
  KebabHorizontalIcon,
  LockIcon,
  ProjectIcon,
  ProjectRoadmapIcon,
  TableIcon,
  XIcon,
} from '@primer/octicons-react'
import type {Actor, Item, Option} from './model'
import {githubURL, message} from './project'
import {useDesk} from './desk'

export function WebLink({href, ...props}: ComponentPropsWithoutRef<'a'> & {href: string}) {
  const desk = useDesk()
  const url = githubURL(href)
  if (!url) return <a {...props} href={href} target="_blank" rel="noreferrer" />
  return (
    <a
      {...props}
      href={url}
      aria-haspopup="dialog"
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        desk.openGitHub(url)
      }}
    />
  )
}

export const LayoutIcon = {
  BOARD_LAYOUT: ProjectIcon,
  TABLE_LAYOUT: TableIcon,
  ROADMAP_LAYOUT: ProjectRoadmapIcon,
}
type ItemStatus = Pick<Item, 'kind' | 'state' | 'isDraft' | 'stateReason'>

function statusIcon(item: ItemStatus): [typeof IssueOpenedIcon, string] {
  if (item.kind === 'DraftIssue') return [IssueDraftIcon, 'muted']
  if (item.kind === 'Redacted') return [LockIcon, 'muted']
  if (item.kind === 'PullRequest') {
    if (item.state === 'MERGED') return [GitMergeIcon, 'done']
    if (item.state === 'CLOSED') return [GitPullRequestClosedIcon, 'danger']
    return item.isDraft ? [GitPullRequestDraftIcon, 'muted'] : [GitPullRequestIcon, 'success']
  }
  if (item.state !== 'CLOSED') return [IssueOpenedIcon, 'success']
  return item.stateReason === 'NOT_PLANNED' ? [CircleSlashIcon, 'muted'] : [IssueClosedIcon, 'done']
}

export function ItemIcon({item, size = 16}: {item: ItemStatus; size?: number}) {
  const [Icon, color] = statusIcon(item)
  return (
    <Icon
      size={size}
      fill={`var(--fgColor-${color})`}
      aria-label={`${item.state.toLowerCase()} ${item.kind}`}
    />
  )
}
const palette: Record<string, string> = {
  GREEN: 'success',
  RED: 'danger',
  BLUE: 'accent',
  YELLOW: 'attention',
  PURPLE: 'done',
  PINK: 'sponsors',
  GRAY: 'neutral',
  ORANGE: 'severe',
}
export function tint(raw?: string) {
  if (raw && /^[0-9a-f]{6}$/i.test(raw)) return '#' + raw
  return `var(--fgColor-${palette[raw || ''] || 'muted'})`
}
export function Pill({option}: {option: Option}) {
  const title = option.description || option.name
  const color = tint(option.color)
  // Repository labels use GitHub's contrast-adjusted token. Project options
  // use the same semantic foreground, background and border as Projects.
  if (color.startsWith('#'))
    return (
      <IssueLabelToken
        as="span"
        className="chip repoLabel"
        size="medium"
        title={title}
        text={option.name}
        fillColor={color}
      />
    )
  const tone = palette[option.color || ''] || 'neutral'
  return (
    <Label
      className="chip"
      title={title}
      style={{
        color,
        backgroundColor: `var(--bgColor-${tone}-muted)`,
        borderColor: `var(--borderColor-${tone}-muted, var(--desk-border))`,
      }}
    >
      {option.name}
    </Label>
  )
}
export function Face({who, size = 20}: {who: Actor; size?: number}) {
  if (who.avatarUrl) return <Avatar src={who.avatarUrl} size={size} alt={who.login} title={who.login} />
  const hues = ['accent', 'sponsors', 'done', 'success', 'severe']
  const tone = hues[who.login.split('').reduce((s, v) => s + v.charCodeAt(0), 0) % hues.length]
  return (
    <span
      role="img"
      aria-label={who.login}
      title={who.login}
      className="face"
      style={{
        background: `var(--bgColor-${tone}-emphasis)`,
        width: size,
        height: size,
        fontSize: size * 0.54,
      }}
    >
      {who.login[0]?.toUpperCase()}
    </span>
  )
}
export function Empty({title, children, icon}: {title: string; children?: ReactNode; icon?: ReactNode}) {
  return (
    <div className="empty">
      {icon}
      <h3>{title}</h3>
      {children}
    </div>
  )
}
export function Failure({text, close}: {text: string; close?: () => void}) {
  if (!text) return null
  return (
    <div className="failure" role="alert">
      <AlertIcon />
      <span className="grow">{text}</span>
      {close && (
        <IconButton
          aria-label="Dismiss error"
          size="small"
          variant="invisible"
          icon={XIcon}
          onClick={close}
        />
      )}
    </div>
  )
}
export type Action = {
  id?: string
  label: string
  run: () => unknown
  icon?: ReactNode
  danger?: boolean
  disabled?: boolean
  keyHint?: string
  checked?: boolean
  current?: boolean
}
type NavButtonProps = {
  label: string
  icon: ReactNode
  onClick: () => void
  current?: boolean
  trailing?: ReactNode
  tooltip?: string
}

export function NavButton({label, icon, onClick, current, trailing, tooltip}: NavButtonProps) {
  return (
    <NavList.Item
      as="button"
      aria-current={current ? 'page' : undefined}
      onClick={onClick}
      tooltipText={tooltip}
    >
      <NavList.LeadingVisual>{icon}</NavList.LeadingVisual>
      <span className="navLabel">{label}</span>
      {trailing && <NavList.TrailingVisual>{trailing}</NavList.TrailingVisual>}
    </NavList.Item>
  )
}

type MenuProps = {
  label: string
  items: (Action | 'divider' | false | null | undefined)[]
  anchor?: ReactElement
  align?: 'start' | 'end'
  className?: string
}
export function Menu({label, anchor, items, align = 'end', className}: MenuProps) {
  return (
    <ActionMenu>
      <ActionMenu.Anchor>
        {anchor ?? (
          <IconButton
            aria-label={label}
            icon={KebabHorizontalIcon}
            size="small"
            className={className}
            variant="invisible"
          />
        )}
      </ActionMenu.Anchor>
      <ActionMenu.Overlay align={align}>
        <ActionList>
          {items.map((it, i) =>
            !it ? null : it === 'divider' ? (
              <ActionList.Divider key={i} />
            ) : (
              <ActionList.Item
                key={it.id ?? it.label}
                aria-current={it.current}
                disabled={it.disabled}
                onSelect={() => {
                  it.run()
                }}
                variant={it.danger ? 'danger' : 'default'}
              >
                {(it.icon || it.checked !== undefined) && (
                  <ActionList.LeadingVisual>
                    {it.checked || it.current ? <CheckIcon /> : it.icon}
                  </ActionList.LeadingVisual>
                )}
                {it.label}
                {it.keyHint && <ActionList.TrailingVisual>{it.keyHint}</ActionList.TrailingVisual>}
              </ActionList.Item>
            ),
          )}
        </ActionList>
      </ActionMenu.Overlay>
    </ActionMenu>
  )
}

export type Anchor = {rect: DOMRect; focus: HTMLElement}
export function anchorAt(el: HTMLElement): Anchor {
  return {rect: el.getBoundingClientRect(), focus: el}
}
export function Floating({
  anchor,
  close,
  children,
  width = 292,
  label,
  align = 'start',
}: {
  anchor: Anchor
  close: () => void
  children: ReactNode
  width?: number
  label: string
  align?: 'end' | 'start'
}) {
  const box = useRef<HTMLDivElement>(null)
  const dismiss = useRef(close)
  dismiss.current = close
  useLayoutEffect(() => {
    const el = box.current!
    function place() {
      const rect = anchor.focus.isConnected ? anchor.focus.getBoundingClientRect() : anchor.rect,
        h = el.offsetHeight
      const left = align === 'start' ? rect.left : rect.right - width
      el.style.left = Math.max(8, Math.min(innerWidth - 8 - width, left)) + 'px'
      el.style.top =
        Math.max(
          8,
          Math.min(
            innerHeight - 8 - h,
            rect.bottom + h + 6 > innerHeight && rect.top > h ? rect.top - h - 4 : rect.bottom + 4,
          ),
        ) + 'px'
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(el)
    const outside = (e: Event) => {
      if (!el.contains(e.target as Node)) dismiss.current()
    }
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('resize', place)
    const first =
      el.querySelector<HTMLElement>(
        '[data-initial],input:not([type=checkbox]),textarea,button[aria-selected=true]',
      ) ?? el.querySelector<HTMLElement>('button')
    first?.focus({preventScroll: true})
    return () => {
      observer.disconnect()
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('resize', place)
    }
  }, [anchor, align, width])
  return createPortal(
    <div
      ref={box}
      style={{width}}
      className="floating"
      role="dialog"
      aria-label={label}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') {
          e.preventDefault()
          close()
          anchor.focus.focus({preventScroll: true})
        }
        if (e.key === 'Tab') {
          close()
          return
        }
        if (
          !['ArrowUp', 'ArrowDown'].includes(e.key) ||
          (e.target as HTMLElement).matches('textarea,input[type=number],input[type=date],select')
        )
          return
        const a = [...box.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
        if (!a.length) return
        e.preventDefault()
        const old = a.indexOf(document.activeElement as HTMLButtonElement)
        a[(old + (e.key === 'ArrowDown' ? 1 : -1) + a.length) % a.length]?.focus()
      }}
    >
      {children}
    </div>,
    document.body,
  )
}

export function Submit({
  children,
  label,
  submit,
  close,
  danger = false,
  wide = false,
  title,
  initialFocusRef,
  disabled = false,
}: {
  children: ReactNode
  label: string
  submit: () => Promise<unknown> | unknown
  close: () => void
  danger?: boolean
  wide?: boolean
  title: string
  initialFocusRef?: React.RefObject<HTMLElement | null> | 'cancel'
  disabled?: boolean
}) {
  const [pending, setPending] = useState(false),
    [error, setError] = useState('')
  const formId = useId()
  const cancel = useRef<HTMLButtonElement>(null)
  const errorBox = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (error) errorBox.current?.scrollIntoView({block: 'nearest'})
  }, [error])
  return (
    <Dialog
      title={title}
      initialFocusRef={initialFocusRef === 'cancel' ? cancel : initialFocusRef}
      width={wide ? 'xlarge' : 'large'}
      onClose={() => {
        if (!pending) close()
      }}
    >
      <form
        className="formStack"
        id={formId}
        onSubmit={async (e) => {
          e.preventDefault()
          if (pending || disabled) return
          setPending(true)
          setError('')
          try {
            const ok = await submit()
            if (ok !== false) close()
          } catch (e) {
            setError(message(e))
          } finally {
            setPending(false)
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            e.currentTarget.requestSubmit()
          }
        }}
      >
        {children}
        {error && (
          <div ref={errorBox}>
            <Failure text={error} />
          </div>
        )}
      </form>
      <Dialog.Footer className="formActions">
        <Button ref={cancel} type="button" onClick={close} disabled={pending}>
          Cancel
        </Button>
        <Button
          type="submit"
          form={formId}
          disabled={disabled || pending}
          loading={pending}
          variant={danger ? 'danger' : 'primary'}
        >
          {label}
        </Button>
      </Dialog.Footer>
    </Dialog>
  )
}

export type Prompt = {
  title: string
  label: string
  text?: string
  danger?: boolean
  input?: string
  hint?: string
  confirmation?: string
  accept: (text: string) => Promise<unknown> | unknown
}
export function PromptBox({prompt, close}: {prompt: Prompt; close: () => void}) {
  const [value, setValue] = useState(prompt.input || '')
  const valid =
    prompt.confirmation !== undefined
      ? value.trim() === prompt.confirmation
      : prompt.input === undefined || !!value.trim()
  return (
    <Submit {...prompt} submit={() => prompt.accept(value.trim())} close={close} disabled={!valid}>
      {prompt.text && <div className="promptCopy">{prompt.text}</div>}
      {prompt.input !== undefined && (
        <input
          autoFocus
          required
          className="input"
          aria-label={prompt.hint || prompt.title}
          placeholder={prompt.hint}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onFocus={(e) => e.target.select()}
        />
      )}
    </Submit>
  )
}
export function Busy({text}: {text: string}) {
  return (
    <div className="busy">
      <Spinner size="small" />
      {text}
    </div>
  )
}
export function useResource<T>(load: () => Promise<T>, key: string) {
  const [result, setResult] = useState<{key: string; data?: T; error?: string}>({key})
  useEffect(() => {
    let active = true
    load().then(
      (data) => {
        if (active) setResult({key, data})
      },
      (err) => {
        if (active) setResult({key, error: message(err)})
      },
    )
    return () => {
      active = false
    }
  }, [key])
  return result.key === key ? result : {key}
}
