import {Fragment, useId, useRef, useState, type KeyboardEvent} from 'react'
import {flushSync} from 'react-dom'
import {
  ActionBar,
  Button,
  CounterLabel,
  Dialog,
  FormControl,
  IconButton,
  NavList,
  SegmentedControl,
  Select,
  Textarea,
  TextInput,
} from '@primer/react'
import {
  BoldIcon,
  CalendarIcon,
  CodeIcon,
  DotFillIcon,
  GearIcon,
  HeadingIcon,
  ItalicIcon,
  IterationsIcon,
  LinkExternalIcon,
  LinkIcon,
  ListOrderedIcon,
  ListUnorderedIcon,
  LockIcon,
  MultiSelectIcon,
  NumberIcon,
  PencilIcon,
  PeopleIcon,
  PlusIcon,
  QuoteIcon,
  RepoIcon,
  SingleSelectIcon,
  TasklistIcon,
  TrashIcon,
  TypographyIcon,
  WorkflowIcon,
} from '@primer/octicons-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {useDesk} from './desk'
import {findRepository} from './githubRead'
import * as api from './githubWrite'
import type {Repo, StatusUpdate, SummaryEdit} from './model'
import {humanDate, localId, message, remember, repositoryOptions, timestamp, writableTypes} from './project'
import {Empty, Failure, Menu, Pill, Submit} from './ui'
import {formatMarkdown, type Format} from './markdownFormat'
import './project-panels.css'

function httpsLink(href?: string) {
  if (!href || !/^https:\/\//i.test(href)) return
  try {
    const url = new URL(href)
    if (!url.username && !url.password) return url.href
  } catch {
    return
  }
}

export function Markdown({children}: {children: string}) {
  return (
    <div className="pp-markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          img: ({alt}) => <>{alt}</>,
          a: ({children, href}) => {
            const url = httpsLink(href)
            return url ? (
              <a href={url} target="_blank" rel="noreferrer">
                {children}
              </a>
            ) : (
              <>{children}</>
            )
          },
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  )
}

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
  function apply(format: Format) {
    const field = input.current
    if (!field || preview || disabled || readOnly) return
    const {selectionStart, selectionEnd, selectionDirection, scrollTop} = field
    const next = formatMarkdown(field.value, selectionStart, selectionEnd, format)
    flushSync(() => change(next.value))
    field.focus({preventScroll: true})
    field.setSelectionRange(next.start, next.end, selectionDirection)
    field.scrollTop = scrollTop
  }
  function shortcut(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      disabled ||
      readOnly ||
      preview ||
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

const health: Record<string, [string, string]> = {
  ON_TRACK: ['On track', 'GREEN'],
  AT_RISK: ['At risk', 'YELLOW'],
  OFF_TRACK: ['Off track', 'RED'],
  INACTIVE: ['Inactive', 'GRAY'],
  COMPLETE: ['Complete', 'PURPLE'],
}

export function StatusLabel({value}: {value: string}) {
  const [name, color] = health[value] ?? [value || 'No status', 'GRAY']
  return <Pill option={{id: value, name, color}} />
}

function currentStatus(updates: StatusUpdate[], status: StatusUpdate) {
  const current = updates.find((s) => s.id === status.id)
  if (!current) throw new Error('This update is no longer available.')
  if (
    current.body !== status.body ||
    current.status !== status.status ||
    current.startDate !== status.startDate ||
    current.targetDate !== status.targetDate
  ) {
    throw new Error('This update has changed. Cancel and review the latest version first.')
  }
  return current
}

export function StatusDialog({
  status,
  draft,
  close,
}: {
  status?: StatusUpdate
  draft?: string
  close: () => void
}) {
  const {p, commit, setNotice, writing} = useDesk()
  const previous = status ?? p.statusUpdates[0]
  const [value, setValue] = useState(previous?.status ?? '')
  const [body, setBody] = useState(status?.body ?? draft ?? '')
  const [startDate, setStart] = useState(previous?.startDate ?? '')
  const [targetDate, setTarget] = useState(previous?.targetDate ?? '')
  const invalid = !!startDate && !!targetDate && targetDate < startDate
  async function save() {
    const data = {body, status: value, startDate, targetDate}
    await commit(
      async (draft, live) => {
        if (status) {
          const old = currentStatus(draft.statusUpdates, status)
          if (live) await api.updateStatus(status.id, data)
          Object.assign(old, data)
        } else if (live) await api.addStatus(draft.id, data)
        else
          draft.statusUpdates.unshift({...data, id: localId(), author: draft.viewer.login, createdAt: timestamp()})
      },
      {forceRefresh: !status},
    )
    setNotice('Status update saved')
  }
  return (
    <Submit
      title={status ? 'Edit status update' : 'Add status update'}
      close={close}
      wide
      label="Save update"
      disabled={!p.canUpdate || !!p.template || invalid || !(body.trim() || value || startDate || targetDate)}
      submit={save}
    >
      <div className="pp-status-inputs">
        <FormControl disabled={writing}>
          <FormControl.Label>Status</FormControl.Label>
          <Select block value={value} onChange={(e) => setValue(e.target.value)}>
            <Select.Option value="">No status</Select.Option>
            {Object.entries(health).map(([key, [title]]) => (
              <Select.Option key={key} value={key}>
                {title}
              </Select.Option>
            ))}
          </Select>
        </FormControl>
        <FormControl disabled={writing}>
          <FormControl.Label>Start date</FormControl.Label>
          <TextInput type="date" block value={startDate} onChange={(e) => setStart(e.target.value)} />
        </FormControl>
        <FormControl disabled={writing}>
          <FormControl.Label>Target date</FormControl.Label>
          <TextInput type="date" block value={targetDate} onChange={(e) => setTarget(e.target.value)} />
        </FormControl>
      </div>
      {invalid && <Failure text="Target date cannot precede start date." />}
      <MarkdownEditor label="Comment" value={body} change={setBody} disabled={writing} />
    </Submit>
  )
}

const labels = {title: 'Project name', shortDescription: 'Short description', readme: 'README'}
type TextKey = keyof typeof labels
type Edits = Partial<Record<TextKey, {original: string; value: string}>>

// Only send changed fields. The workspace can refresh while an editor is open.
export function projectChanges(current: SummaryEdit, edits: Edits) {
  const patch: SummaryEdit = {}
  for (const key of Object.keys(edits) as TextKey[]) {
    const {original, value} = edits[key]!
    const next = key === 'title' ? value.trim() : value
    if (current[key] === next) continue
    if (current[key] !== original)
      throw new Error(labels[key] + ' has changed. Copy your edits, then cancel to see the latest version.')
    patch[key] = next
  }
  return patch
}

function useProjectEditor() {
  const {p, commit, setNotice} = useDesk()
  const [edits, setEdits] = useState<Edits>({})
  function change(key: TextKey, value: string) {
    const next = {...edits}
    if (value === p[key]) delete next[key]
    else next[key] = {original: edits[key]?.original ?? p[key], value}
    setEdits(next)
  }
  async function save(setting?: Pick<SummaryEdit, 'public' | 'closed'>) {
    await commit(async (draft, live) => {
      const patch = setting ?? projectChanges(draft, edits)
      if (!Object.keys(patch).length) return
      if (live) await api.editProject(draft.id, patch)
      Object.assign(draft, patch)
    })
    if (!setting) setEdits({})
    setNotice('Project updated')
  }
  return {
    change,
    save,
    dirty: !!Object.keys(edits).length,
    cancel: () => setEdits({}),
    get: (key: TextKey) => edits[key]?.value ?? p[key],
  }
}

function saveShortcut(e: KeyboardEvent<HTMLFormElement>) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && !e.nativeEvent.isComposing) {
    e.preventDefault()
    e.currentTarget.requestSubmit()
  }
}

function DetailField({name}: {name: 'shortDescription' | 'readme'}) {
  const {p, writing} = useDesk()
  const {save, cancel, get, change, dirty} = useProjectEditor()
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState('')
  const readme = name === 'readme'
  const label = labels[name]
  return (
    <section className="pp-section">
      {!editing ? (
        <>
          <div className="pp-row">
            <h3 className="grow">{label}</h3>
            {p.canUpdate && (
              <IconButton
                variant="invisible"
                icon={PencilIcon}
                size="small"
                aria-label={readme ? 'Edit README' : 'Edit short description'}
                onClick={() => {
                  setError('')
                  setEditing(true)
                }}
              />
            )}
          </div>
          {!p[name] ? (
            <span className="muted">{readme ? 'No README yet.' : 'No description yet.'}</span>
          ) : readme ? (
            <Markdown>{p.readme}</Markdown>
          ) : (
            <div className="pp-description">{p.shortDescription}</div>
          )}
        </>
      ) : (
        <form
          className="formStack"
          onKeyDown={saveShortcut}
          onSubmit={async (e) => {
            e.preventDefault()
            if (!dirty || !p.canUpdate || writing) return
            setError('')
            try {
              await save()
              setEditing(false)
            } catch (e) {
              setError(message(e))
            }
          }}
        >
          {readme ? (
            <MarkdownEditor
              label={label}
              value={get(name)}
              change={(text) => change(name, text)}
              autoFocus
              disabled={writing}
            />
          ) : (
            <FormControl disabled={writing}>
              <FormControl.Label>{label}</FormControl.Label>
              <Textarea
                block
                autoFocus
                rows={3}
                resize="vertical"
                value={get(name)}
                onChange={(e) => change(name, e.target.value)}
              />
            </FormControl>
          )}
          <Failure text={error} />
          <div className="formActions">
            <Button
              type="button"
              disabled={writing}
              onClick={() => {
                cancel()
                setEditing(false)
              }}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={writing || !p.canUpdate || !dirty}>
              Save
            </Button>
          </div>
        </form>
      )}
    </section>
  )
}

export function ProjectDetails({close}: {close: () => void}) {
  const {p, commit, prompt, setModal, setNotice} = useDesk()
  function remove(status: StatusUpdate) {
    prompt({
      title: 'Delete status update?',
      danger: true,
      label: 'Delete update',
      text: 'This permanently removes the update from ' + p.title + '.',
      accept: async () => {
        await commit(async (draft, live) => {
          currentStatus(draft.statusUpdates, status)
          if (live) await api.deleteStatus(status.id)
          draft.statusUpdates = draft.statusUpdates.filter((s) => s.id !== status.id)
        })
        setNotice('Status update deleted')
      },
    })
  }
  return (
    <Dialog position="right" width={500} title="Project details" onClose={close} renderFooter={() => null}>
      <div className="pp-details">
        <h2 className="pp-row">
          {!p.public && <LockIcon />}
          {p.title}
        </h2>
        <DetailField name="shortDescription" />
        <DetailField name="readme" />
        {(!p.template || p.statusUpdates.length > 0) && (
          <section className="pp-section">
            <div className="pp-row">
              <h3 className="grow">
                Status updates <CounterLabel>{p.statusUpdates.length}</CounterLabel>
              </h3>
              {p.canUpdate && !p.template && (
                <Button size="small" leadingVisual={PlusIcon} onClick={() => setModal({type: 'update'})}>
                  Add update
                </Button>
              )}
            </div>
            {!p.statusUpdates.length && <span className="muted">No status updates yet.</span>}
            {p.statusUpdates.map((s) => (
              <article key={s.id} className="pp-status">
                <header className="pp-row">
                  <StatusLabel value={s.status} />
                  <span className="grow truncate">{s.author}</span>
                  <time dateTime={s.createdAt} className="muted">
                    {humanDate(s.createdAt)}
                  </time>
                  {p.canUpdate && !p.template && (
                    <Menu
                      label="Status update options"
                      items={[
                        {
                          label: 'Edit update',
                          icon: <PencilIcon />,
                          run: () => setModal({type: 'update', status: s}),
                        },
                        {label: 'Delete update', danger: true, icon: <TrashIcon />, run: () => remove(s)},
                      ]}
                    />
                  )}
                </header>
                {(s.startDate || s.targetDate) && (
                  <div className="pp-row muted pp-dates">
                    <CalendarIcon />
                    {s.startDate && 'Start ' + humanDate(s.startDate)}
                    {s.startDate && s.targetDate && ' · '}
                    {s.targetDate && 'Target ' + humanDate(s.targetDate)}
                  </div>
                )}
                {s.body && <Markdown>{s.body}</Markdown>}
              </article>
            ))}
          </section>
        )}
      </div>
    </Dialog>
  )
}

function Repositories() {
  const {p, live, commit, prompt, setNotice} = useDesk()
  function link(repo?: Repo) {
    const action = repo ? 'Unlink repository' : 'Link repository'
    prompt({
      title: action,
      label: action,
      danger: !!repo,
      text: repo
        ? 'Unlink ' + repo.nameWithOwner + '? Its issues and pull requests stay in this project.'
        : 'Enter a repository as owner/name.',
      input: repo ? undefined : p.owner + '/',
      hint: 'Repository name',
      accept: async (input) => {
        await commit(async (draft, remote) => {
          if (repo) {
            if (remote) await api.linkRepository(draft.id, repo.id, false)
            draft.repositories = draft.repositories.filter((r) => r.id !== repo.id)
          } else {
            const name = input.replace(/^https:\/\/github\.com\//i, '').replace(/\/$/, '')
            if (!/^[\w.-]+\/[\w.-]+$/.test(name)) throw new Error('Enter a repository as owner/name.')
            if (draft.repositories.some((r) => r.nameWithOwner.toLowerCase() === name.toLowerCase())) {
              throw new Error('This repository is already linked.')
            }
            const added = remote
              ? await findRepository(name)
              : (draft.items.find((i) => i.repo?.nameWithOwner.toLowerCase() === name.toLowerCase())?.repo ?? {
                  id: localId(),
                  nameWithOwner: name,
                  isPrivate: true,
                })
            if (draft.repositories.some((r) => r.id === added.id))
              throw new Error('This repository is already linked.')
            if (remote) await api.linkRepository(draft.id, added.id, true)
            draft.repositories.push(added)
          }
        })
        setNotice(repo ? 'Repository unlinked' : 'Repository linked')
      },
    })
  }
  return (
    <>
      <div className="pp-row pp-heading">
        <h2 className="grow">
          Linked repositories <CounterLabel>{p.repositories.length}</CounterLabel>
        </h2>
        {p.canUpdate && (
          <Button size="small" leadingVisual={LinkIcon} onClick={() => link()}>
            Link repository
          </Button>
        )}
      </div>
      <div className="pp-list">
        {!p.repositories.length && <div className="pp-row muted">No linked repositories.</div>}
        {p.repositories.map((repo) => (
          <div key={repo.id} className="pp-row">
            {repo.isPrivate ? <LockIcon /> : <RepoIcon />}
            <span className="grow truncate">{repo.nameWithOwner}</span>
            {p.canUpdate && (
              <Button size="small" aria-label={'Unlink ' + repo.nameWithOwner} onClick={() => link(repo)}>
                Unlink
              </Button>
            )}
          </div>
        ))}
      </div>
      {!live && <p className="muted">Sample repositories stay on this device.</p>}
    </>
  )
}

function DefaultRepository() {
  const {p, base, setNotice} = useDesk()
  const [preferred, setPreferred] = useState<string>()
  const {repos, defaultRepo} = repositoryOptions(p, preferred)
  if (!p.canUpdate || !repos.length) return null
  return (
    <FormControl>
      <FormControl.Label>Default repository</FormControl.Label>
      <Select
        block
        value={defaultRepo.id}
        onChange={(e) => {
          const id = e.target.value
          remember(base + ':repository', id)
          setPreferred(id)
          setNotice('Default repository saved on this device')
        }}
      >
        {repos.map((r) => (
          <Select.Option value={r.id} key={r.id}>
            {r.nameWithOwner}
          </Select.Option>
        ))}
      </Select>
      <FormControl.Caption>Used for new issues and draft conversions on this device.</FormControl.Caption>
    </FormControl>
  )
}

function ProjectCopies() {
  const {p, live, writing, prompt, commit, setModal, setNotice} = useDesk()
  const templateLabel = p.template ? 'Remove from templates' : 'Make template'
  const changeTemplate = () =>
    prompt({
      title: templateLabel + '?',
      label: templateLabel,
      text: p.template
        ? 'Keep the project and stop offering it as an organization template.'
        : 'Allow members of ' +
          p.owner +
          ' to use this project as a template. Status updates are unavailable for templates.',
      accept: async () => {
        await commit(async (draft, remote) => {
          if (draft.template !== p.template)
            throw Error('Template settings have changed. Check the latest project settings.')
          if (remote) await api.setTemplate(draft.id, !p.template)
          draft.template = !p.template
        })
        setNotice(p.template ? 'Project removed from templates' : 'Project marked as a template')
      },
    })
  return (
    <>
      {!p.user && (p.canUpdate || live) && (
        <>
          <h2 className="pp-section-title">Templates</h2>
          <div className="pp-list">
            {p.canUpdate && (
              <div className="pp-row">
                <div className="grow">
                  <strong>{templateLabel}</strong>
                  <div className="muted">
                    {p.template
                      ? 'This project is a template.'
                      : 'Use this project as a starting point for other projects.'}
                  </div>
                </div>
                <Button disabled={writing} onClick={changeTemplate}>
                  {templateLabel}
                </Button>
              </div>
            )}
            {live && (
              <div className="pp-row">
                <div className="grow">
                  <strong>Copy as template</strong>
                  <div className="muted">Create a separate template in an organization.</div>
                </div>
                <Button disabled={writing} onClick={() => setModal({type: 'template'})}>
                  Copy as template
                </Button>
              </div>
            )}
          </div>
        </>
      )}
      {live && (
        <>
          <h2 className="pp-section-title">More options</h2>
          <div className="pp-list">
            <div className="pp-row">
              <div className="grow">
                <strong>Make a copy</strong>
                <div className="muted">Start a new project with this project's configuration.</div>
              </div>
              <Button disabled={writing} onClick={() => setModal({type: 'copy'})}>
                Make a copy
              </Button>
            </div>
          </div>
        </>
      )}
    </>
  )
}

function General() {
  const {p, live, writing, handle, prompt, removeProject} = useDesk()
  const {save, cancel, dirty, get, change} = useProjectEditor()
  const title = get('title')
  const visibility = p.public ? 'Make private' : 'Make public'
  const lifecycle = p.closed ? 'Reopen project' : 'Close project'
  const canChangeState = p.canUpdate && (p.closed ? p.canReopen : p.canClose) !== false
  const identifier = p.owner + '#' + p.number
  return (
    <>
      <h2 className="pp-heading">Project settings</h2>
      <form
        className="formStack"
        onKeyDown={saveShortcut}
        onSubmit={(e) => {
          e.preventDefault()
          if (!dirty || !p.canUpdate || writing || !title.trim()) return
          void handle(() => save())
        }}
      >
        <FormControl required disabled={!p.canUpdate || writing}>
          <FormControl.Label>{labels.title}</FormControl.Label>
          <TextInput block value={title} onChange={(e) => change('title', e.target.value)} />
        </FormControl>
        <DefaultRepository />
        <FormControl disabled={!p.canUpdate || writing}>
          <FormControl.Label>{labels.shortDescription}</FormControl.Label>
          <Textarea
            block
            resize="vertical"
            rows={3}
            value={get('shortDescription')}
            onChange={(e) => change('shortDescription', e.target.value)}
          />
        </FormControl>
        {p.canUpdate ? (
          <MarkdownEditor
            label="README"
            value={get('readme')}
            disabled={writing}
            change={(readme) => change('readme', readme)}
          />
        ) : (
          <div>
            <strong>README</strong>
            <Markdown>{p.readme || 'No README yet.'}</Markdown>
          </div>
        )}
        {p.canUpdate && (
          <div className="pp-row">
            <Button type="submit" variant="primary" disabled={!title.trim() || !dirty || writing}>
              Save changes
            </Button>
            {dirty && (
              <Button type="button" variant="invisible" disabled={writing} onClick={cancel}>
                Cancel
              </Button>
            )}
          </div>
        )}
      </form>
      <ProjectCopies />
      <h2 className="pp-section-title">Danger zone</h2>
      <div className="pp-list pp-danger">
        <div className="pp-row">
          <div className="grow">
            <strong>Change visibility</strong>
            <div className="muted">This project is {p.public ? 'public' : 'private'}.</div>
          </div>
          {p.canUpdate && (
            <Button
              variant="danger"
              disabled={writing}
              onClick={() =>
                prompt({
                  title: 'Make “' + p.title + '” ' + (p.public ? 'private' : 'public') + '?',
                  text: !live
                    ? 'This changes the visibility setting of the local sample only.'
                    : p.public
                      ? 'Only people with access will be able to view the project.'
                      : 'Anyone on the internet will be able to view the project, including drafts. Private repository items keep their permissions.',
                  label: visibility,
                  danger: true,
                  accept: () => save({public: !p.public}),
                })
              }
            >
              {visibility}
            </Button>
          )}
        </div>
        <div className="pp-row">
          <div className="grow">
            <strong>{lifecycle}</strong>
            <div className="muted">
              {p.closed ? 'Return this project to the open projects list.' : 'You can reopen this project later.'}
            </div>
          </div>
          {canChangeState && (
            <Button
              variant="danger"
              disabled={writing}
              onClick={() =>
                prompt({
                  title: lifecycle + '?',
                  label: lifecycle,
                  danger: !p.closed,
                  text:
                    'Move “' +
                    p.title +
                    '” to the ' +
                    (p.closed ? 'open' : 'closed') +
                    ' projects list? All project items will be preserved.',
                  accept: () => save({closed: !p.closed}),
                })
              }
            >
              {lifecycle}
            </Button>
          )}
        </div>
        {live && p.canUpdate && (
          <div className="pp-row">
            <div className="grow">
              <strong>Delete project</strong>
              <div className="muted">Permanently delete this project and its drafts.</div>
            </div>
            <Button
              variant="danger"
              disabled={writing}
              onClick={() =>
                prompt({
                  title: 'Delete “' + p.title + '” from GitHub?',
                  label: 'Delete this project',
                  danger: true,
                  text:
                    'Everyone will lose the project, drafts, fields and views. Repository issues and pull requests will remain.\n\nType ' +
                    identifier +
                    ' to confirm.',
                  input: '',
                  hint: 'Project identifier',
                  confirmation: identifier,
                  accept: (text) => removeProject(p, text),
                })
              }
            >
              Delete this project
            </Button>
          </div>
        )}
      </div>
    </>
  )
}

const icons: Record<string, typeof CalendarIcon> = {
  TEXT: TypographyIcon,
  DATE: CalendarIcon,
  NUMBER: NumberIcon,
  ITERATION: IterationsIcon,
  SINGLE_SELECT: SingleSelectIcon,
  MULTI_SELECT: MultiSelectIcon,
}

export function Settings() {
  const {p, live, openGitHub, fieldDialog} = useDesk()
  const [repos, setRepos] = useState(false)
  return (
    <div className="pp-layout">
      <NavList className="pp-nav" aria-label="Project settings">
        <NavList.Item as="button" aria-current={!repos ? 'page' : undefined} onClick={() => setRepos(false)}>
          <NavList.LeadingVisual>
            <GearIcon />
          </NavList.LeadingVisual>
          Project settings
        </NavList.Item>
        {live && (
          <NavList.Item
            as="button"
            onClick={() => openGitHub(p.url + '/settings/access')}
            tooltipText="Manage access on GitHub"
          >
            <NavList.LeadingVisual>
              <PeopleIcon />
            </NavList.LeadingVisual>
            Manage access
            <NavList.TrailingVisual>
              <LinkExternalIcon />
            </NavList.TrailingVisual>
          </NavList.Item>
        )}
        <NavList.Item as="button" aria-current={repos ? 'page' : undefined} onClick={() => setRepos(true)}>
          <NavList.LeadingVisual>
            <RepoIcon />
          </NavList.LeadingVisual>
          Linked repositories
        </NavList.Item>
        <NavList.Group title="Fields">
          {p.fields
            .filter((f) => writableTypes.includes(f.type))
            .map((f) => {
              const Icon = icons[f.type]
              return (
                <NavList.Item key={f.id} as="button" onClick={() => fieldDialog(f)}>
                  <NavList.LeadingVisual>
                    <Icon />
                  </NavList.LeadingVisual>
                  {f.name}
                  {f.isIssueField && (
                    <NavList.TrailingVisual>
                      <LinkIcon aria-label="Issue field" />
                    </NavList.TrailingVisual>
                  )}
                </NavList.Item>
              )
            })}
          {p.canUpdate && (
            <NavList.Item as="button" onClick={() => fieldDialog()}>
              <NavList.LeadingVisual>
                <PlusIcon />
              </NavList.LeadingVisual>
              New field
            </NavList.Item>
          )}
        </NavList.Group>
      </NavList>
      <div className="pp-body" hidden={repos}>
        <div className="pp-content">
          <General />
        </div>
      </div>
      {repos && (
        <div className="pp-body">
          <div className="pp-content">
            <Repositories />
          </div>
        </div>
      )}
    </div>
  )
}

export function Workflows() {
  const {p, live, openGitHub} = useDesk()
  const [id, setId] = useState('')
  const selected = p.workflows.find((w) => w.id === id) ?? p.workflows[0]
  const workflowsURL = p.url + '/workflows'
  const target = selected?.fullDatabaseId ? workflowsURL + '/' + selected.fullDatabaseId : workflowsURL
  const enabled = p.workflows.filter((w) => w.enabled).length
  const warning = p.warnings?.find((w) => /workflow/i.test(w))
  return (
    <div className="pp-layout">
      <NavList className="pp-nav" aria-label="Project workflows">
        {live && (
          <NavList.Item as="button" onClick={() => openGitHub(workflowsURL + '/issue-status-sync')}>
            <NavList.LeadingVisual>
              <LinkIcon />
            </NavList.LeadingVisual>
            Sync with issue status
            <NavList.TrailingVisual>
              <LinkExternalIcon />
            </NavList.TrailingVisual>
          </NavList.Item>
        )}
        <NavList.Group title="Default workflows">
          {p.workflows.map((w) => (
            <NavList.Item
              key={w.id}
              as="button"
              aria-current={w === selected ? 'page' : undefined}
              onClick={() => setId(w.id)}
            >
              <NavList.LeadingVisual>
                <DotFillIcon
                  fill={w.enabled ? 'var(--fgColor-success)' : 'var(--fgColor-muted)'}
                  aria-label={w.enabled ? 'Enabled' : 'Disabled'}
                />
              </NavList.LeadingVisual>
              {w.name}
            </NavList.Item>
          ))}
        </NavList.Group>
        {live && (
          <NavList.Item as="button" onClick={() => openGitHub(workflowsURL)}>
            <NavList.LeadingVisual>
              <WorkflowIcon />
            </NavList.LeadingVisual>
            All workflows on GitHub
            <NavList.TrailingVisual>
              <LinkExternalIcon />
            </NavList.TrailingVisual>
          </NavList.Item>
        )}
      </NavList>
      <div className="pp-body">
        <div className="pp-content">
          {selected ? (
            <>
              <div className="pp-row pp-heading">
                <h2 className="grow">{selected.name}</h2>
                <Pill
                  option={{
                    id: selected.id,
                    name: selected.enabled ? 'Enabled' : 'Disabled',
                    color: selected.enabled ? 'GREEN' : 'GRAY',
                  }}
                />
              </div>
              <div className="pp-row muted">
                <WorkflowIcon /> Workflow #{selected.number} · {enabled} of {p.workflows.length} workflows enabled
              </div>
              {selected.createdAt && (
                <div className="pp-workflows pp-list">
                  <div className="pp-row">
                    <strong className="grow">Created</strong>
                    {humanDate(selected.createdAt)}
                  </div>
                  <div className="pp-row">
                    <strong className="grow">Last updated</strong>
                    {humanDate(selected.updatedAt)}
                  </div>
                </div>
              )}
            </>
          ) : warning ? (
            <Failure text={warning} />
          ) : (
            <Empty title="No workflows" icon={<WorkflowIcon size={32} />} />
          )}
          {live ? (
            <div className="pp-workflows">
              <p>Manage triggers, filters and actions for {p.title} on GitHub.</p>
              <Button leadingVisual={LinkExternalIcon} onClick={() => openGitHub(target)}>
                Manage on GitHub
              </Button>
            </div>
          ) : (
            <p className="pp-workflows muted">
              This sample shows workflow status. Connect to GitHub to manage workflows.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
