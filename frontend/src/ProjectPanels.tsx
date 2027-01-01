import {useState, type KeyboardEvent, type ReactNode} from 'react'
import {
  Button,
  CounterLabel,
  Dialog,
  FormControl,
  IconButton,
  NavList,
  Select,
  Textarea,
  TextInput,
} from '@primer/react'
import {
  CalendarIcon,
  DotFillIcon,
  GearIcon,
  IterationsIcon,
  LinkIcon,
  LockIcon,
  MarkGithubIcon,
  MultiSelectIcon,
  NumberIcon,
  PencilIcon,
  PeopleIcon,
  PlusIcon,
  RepoIcon,
  SingleSelectIcon,
  TrashIcon,
  TypographyIcon,
  WorkflowIcon,
} from '@primer/octicons-react'
import {Markdown, MarkdownEditor} from './Markdown'
import {useDesk} from './desk'
import {findRepository, parseRepositoryName} from './githubRead'
import * as api from './githubWrite'
import type {Project, Repo, StatusUpdate, SummaryEdit} from './model'
import {humanDate, localId, message, remember, repositoryOptions, timestamp, writableTypes} from './project'
import {Empty, Failure, Menu, NavButton, Pill, Submit} from './ui'
import './project-panels.css'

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
  const fields = ['body', 'status', 'startDate', 'targetDate'] as const
  if (fields.some((key) => current[key] !== status[key]))
    throw new Error('This update has changed. Cancel and review the latest version first.')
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
          draft.statusUpdates.unshift({
            ...data,
            id: localId(),
            author: draft.viewer.login,
            createdAt: timestamp(),
          })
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
  function field(key: TextKey) {
    return {
      label: labels[key],
      value: edits[key]?.value ?? p[key],
      change(value: string) {
        const next = {...edits}
        if (value === p[key]) delete next[key]
        else next[key] = {original: edits[key]?.original ?? p[key], value}
        setEdits(next)
      },
    }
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
  return {field, save, dirty: !!Object.keys(edits).length, cancel: () => setEdits({})}
}

function saveShortcut(e: KeyboardEvent<HTMLFormElement>) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && !e.nativeEvent.isComposing) {
    e.preventDefault()
    e.currentTarget.requestSubmit()
  }
}

type DetailName = 'shortDescription' | 'readme'
type Editor = ReturnType<typeof useProjectEditor>

function DetailInput({name, editor, autoFocus}: {name: DetailName; editor: Editor; autoFocus?: boolean}) {
  const {p, writing} = useDesk()
  const disabled = !p.canUpdate || writing
  const field = editor.field(name)
  if (name === 'readme') return <MarkdownEditor {...field} autoFocus={autoFocus} disabled={disabled} />
  return (
    <FormControl disabled={disabled}>
      <FormControl.Label>{field.label}</FormControl.Label>
      <Textarea
        block
        autoFocus={autoFocus}
        rows={3}
        resize="vertical"
        value={field.value}
        onChange={(e) => field.change(e.target.value)}
      />
    </FormControl>
  )
}

function EditDetail({name, close}: {name: DetailName; close: () => void}) {
  const {p, writing} = useDesk()
  const editor = useProjectEditor()
  const [error, setError] = useState('')
  const canSave = editor.dirty && p.canUpdate && !writing
  return (
    <form
      className="formStack"
      onKeyDown={saveShortcut}
      onSubmit={async (e) => {
        e.preventDefault()
        if (!canSave) return
        setError('')
        try {
          await editor.save()
          close()
        } catch (e) {
          setError(message(e))
        }
      }}
    >
      <DetailInput name={name} editor={editor} autoFocus />
      <Failure text={error} />
      <div className="formActions">
        <Button type="button" disabled={writing} onClick={close}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={!canSave}>
          Save
        </Button>
      </div>
    </form>
  )
}

function DetailField({name}: {name: DetailName}) {
  const {p} = useDesk()
  const [editing, setEditing] = useState(false)
  const readme = name === 'readme'
  return (
    <section className="pp-section">
      {editing ? (
        <EditDetail name={name} close={() => setEditing(false)} />
      ) : (
        <>
          <div className="pp-row">
            <h3 className="grow">{labels[name]}</h3>
            {p.canUpdate && (
              <IconButton
                variant="invisible"
                icon={PencilIcon}
                size="small"
                aria-label={readme ? 'Edit README' : 'Edit short description'}
                onClick={() => setEditing(true)}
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
      )}
    </section>
  )
}

export function ProjectDetails({close}: {close: () => void}) {
  const {p, commit, prompt, setModal, setNotice} = useDesk()
  const canEditUpdates = p.canUpdate && !p.template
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
              {canEditUpdates && (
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
                  {canEditUpdates && (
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

async function linkRepository(project: Project, live: boolean, input: string) {
  const name = parseRepositoryName(input)
  const matches = (repo?: Repo) => repo?.nameWithOwner.toLowerCase() === name.toLowerCase()
  const duplicate = 'This repository is already linked.'
  if (project.repositories.some(matches)) throw Error(duplicate)
  const repo = live
    ? await findRepository(name)
    : (project.items.find((item) => matches(item.repo))?.repo ?? {
        id: localId(),
        nameWithOwner: name,
        isPrivate: true,
      })
  if (project.repositories.some((r) => r.id === repo.id)) throw Error(duplicate)
  if (live) await api.linkRepository(project.id, repo.id, true)
  project.repositories.push(repo)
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
          } else await linkRepository(draft, remote, input)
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

function SettingRow({
  title,
  label = title,
  children,
  danger,
  onClick,
}: {
  title: string
  label?: string
  children: ReactNode
  danger?: boolean
  onClick?: () => void
}) {
  const {writing} = useDesk()
  return (
    <div className="pp-row">
      <div className="grow">
        <strong>{title}</strong>
        <div className="muted">{children}</div>
      </div>
      {onClick && (
        <Button variant={danger ? 'danger' : 'default'} disabled={writing} onClick={onClick}>
          {label}
        </Button>
      )}
    </div>
  )
}

function ProjectCopies() {
  const {p, live, prompt, commit, setModal, setNotice} = useDesk()
  const templateLabel = p.template ? 'Remove from templates' : 'Make template'
  const changeTemplate = () =>
    prompt({
      title: templateLabel + '?',
      label: templateLabel,
      text: p.template
        ? 'Keep the project and stop offering it as an organization template.'
        : `Allow members of ${p.owner} to use this project as a template. Status updates are unavailable for templates.`,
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
              <SettingRow title={templateLabel} onClick={changeTemplate}>
                {p.template
                  ? 'This project is a template.'
                  : 'Use this project as a starting point for other projects.'}
              </SettingRow>
            )}
            {live && (
              <SettingRow title="Copy as template" onClick={() => setModal({type: 'template'})}>
                Create a separate template in an organization.
              </SettingRow>
            )}
          </div>
        </>
      )}
      {live && (
        <>
          <h2 className="pp-section-title">More options</h2>
          <div className="pp-list">
            <SettingRow title="Make a copy" onClick={() => setModal({type: 'copy'})}>
              Start a new project with this project's configuration.
            </SettingRow>
          </div>
        </>
      )}
    </>
  )
}

function DangerZone({save}: Pick<Editor, 'save'>) {
  const {p, live, prompt, removeProject} = useDesk()
  const visibility = p.public ? 'Make private' : 'Make public'
  const lifecycle = p.closed ? 'Reopen project' : 'Close project'
  const canChangeState = p.canUpdate && (p.closed ? p.canReopen : p.canClose) !== false

  function changeVisibility() {
    prompt({
      title: `Make “${p.title}” ${p.public ? 'private' : 'public'}?`,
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

  function changeState() {
    prompt({
      title: lifecycle + '?',
      label: lifecycle,
      danger: !p.closed,
      text: `Move “${p.title}” to the ${p.closed ? 'open' : 'closed'} projects list? All project items will be preserved.`,
      accept: () => save({closed: !p.closed}),
    })
  }

  function confirmDelete() {
    const identifier = p.owner + '#' + p.number
    prompt({
      title: `Delete “${p.title}” from GitHub?`,
      label: 'Delete this project',
      danger: true,
      text: `Everyone will lose the project, drafts, fields and views. Repository issues and pull requests will remain.\n\nType ${identifier} to confirm.`,
      input: '',
      hint: 'Project identifier',
      confirmation: identifier,
      accept: (text) => removeProject(p, text),
    })
  }

  return (
    <>
      <h2 className="pp-section-title">Danger zone</h2>
      <div className="pp-list pp-danger">
        <SettingRow
          title="Change visibility"
          label={visibility}
          danger
          onClick={p.canUpdate ? changeVisibility : undefined}
        >
          This project is {p.public ? 'public' : 'private'}.
        </SettingRow>
        <SettingRow title={lifecycle} danger onClick={canChangeState ? changeState : undefined}>
          {p.closed ? 'Return this project to the open projects list.' : 'You can reopen this project later.'}
        </SettingRow>
        {live && p.canUpdate && (
          <SettingRow title="Delete project" label="Delete this project" danger onClick={confirmDelete}>
            Permanently delete this project and its drafts.
          </SettingRow>
        )}
      </div>
    </>
  )
}

function General() {
  const {p, writing, handle} = useDesk()
  const editor = useProjectEditor()
  const title = editor.field('title')
  const canSave = editor.dirty && p.canUpdate && !writing && !!title.value.trim()
  return (
    <>
      <h2 className="pp-heading">Project settings</h2>
      <form
        className="formStack"
        onKeyDown={saveShortcut}
        onSubmit={(e) => {
          e.preventDefault()
          if (canSave) void handle(() => editor.save())
        }}
      >
        <FormControl required disabled={!p.canUpdate || writing}>
          <FormControl.Label>{title.label}</FormControl.Label>
          <TextInput block value={title.value} onChange={(e) => title.change(e.target.value)} />
        </FormControl>
        <DefaultRepository />
        <DetailInput name="shortDescription" editor={editor} />
        {p.canUpdate ? (
          <DetailInput name="readme" editor={editor} />
        ) : (
          <div>
            <strong>README</strong>
            <Markdown>{p.readme || 'No README yet.'}</Markdown>
          </div>
        )}
        {p.canUpdate && (
          <div className="pp-row">
            <Button type="submit" variant="primary" disabled={!canSave}>
              Save changes
            </Button>
            {editor.dirty && (
              <Button type="button" variant="invisible" disabled={writing} onClick={editor.cancel}>
                Cancel
              </Button>
            )}
          </div>
        )}
      </form>
      <ProjectCopies />
      <DangerZone save={editor.save} />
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

function GitHubLink({
  icon,
  url,
  label,
  tooltip,
}: {
  icon: ReactNode
  url: string
  label: string
  tooltip?: string
}) {
  const {live, openGitHub} = useDesk()
  if (!live) return null
  return (
    <NavButton
      icon={icon}
      label={label}
      onClick={() => openGitHub(url)}
      tooltip={tooltip}
      trailing={<MarkGithubIcon />}
    />
  )
}

export function Settings() {
  const {p, fieldDialog} = useDesk()
  const [repos, setRepos] = useState(false)
  return (
    <div className="pp-layout">
      <NavList className="pp-nav" aria-label="Project settings">
        <NavButton
          icon={<GearIcon />}
          label="Project settings"
          current={!repos}
          onClick={() => setRepos(false)}
        />
        <GitHubLink
          icon={<PeopleIcon />}
          url={p.url + '/settings/access'}
          label="Manage access"
          tooltip="Manage access on GitHub"
        />
        <NavButton
          icon={<RepoIcon />}
          label="Linked repositories"
          current={repos}
          onClick={() => setRepos(true)}
        />
        <NavList.Group title="Fields">
          {p.fields
            .filter((f) => writableTypes.includes(f.type))
            .map((f) => {
              const Icon = icons[f.type]
              return (
                <NavButton
                  key={f.id}
                  icon={<Icon />}
                  label={f.name}
                  onClick={() => fieldDialog(f)}
                  trailing={f.isIssueField && <LinkIcon aria-label="Issue field" />}
                />
              )
            })}
          {p.canUpdate && <NavButton icon={<PlusIcon />} label="New field" onClick={() => fieldDialog()} />}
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
        <GitHubLink
          icon={<LinkIcon />}
          url={workflowsURL + '/issue-status-sync'}
          label="Sync with issue status"
        />
        <NavList.Group title="Default workflows">
          {p.workflows.map((w) => (
            <NavButton
              key={w.id}
              label={w.name}
              current={w === selected}
              onClick={() => setId(w.id)}
              icon={
                <DotFillIcon
                  fill={w.enabled ? 'var(--fgColor-success)' : 'var(--fgColor-muted)'}
                  aria-label={w.enabled ? 'Enabled' : 'Disabled'}
                />
              }
            />
          ))}
        </NavList.Group>
        <GitHubLink icon={<WorkflowIcon />} url={workflowsURL} label="All workflows on GitHub" />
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
                <WorkflowIcon /> Workflow #{selected.number} · {enabled} of {p.workflows.length} workflows
                enabled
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
              <Button leadingVisual={MarkGithubIcon} onClick={() => openGitHub(target)}>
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
