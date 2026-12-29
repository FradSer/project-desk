import {useRef, useState} from 'react'
import {Button, Dialog, Label, SegmentedControl} from '@primer/react'
import {
  AiModelIcon,
  ArrowRightIcon,
  CommentAiIcon,
  LinkExternalIcon,
  LockIcon,
  MarkGithubIcon,
  ProjectIcon,
  SearchIcon,
} from '@primer/octicons-react'
import {listProjects} from './githubRead'
import {newProject, PartialWriteError} from './githubWrite'
import {useDesk} from './desk'
import {native, readTarget} from './workspace'
import {parseTarget, urlFor, message} from './project'
import type {ProjectSummary, Target} from './model'
import {Failure, ItemIcon, LayoutIcon, PromptBox, Submit} from './ui'
import {AddItem, ConvertDraft} from './AddItem'
import {FieldDialog} from './FieldDialog'
import {StatusDialog} from './ProjectPanels'

function OwnerType({user, set}: {user: boolean; set: (v: boolean) => void}) {
  return (
    <SegmentedControl aria-label="Owner type" onChange={(i) => set(i === 1)}>
      <SegmentedControl.Button selected={!user}>Organization</SegmentedControl.Button>
      <SegmentedControl.Button selected={user}>User</SegmentedControl.Button>
    </SegmentedControl>
  )
}

function Connection({close}: {close: () => void}) {
  const {p, live, showSample, connect, connecting, connectError, setConnectError, openGitHub, setModal} = useDesk()
  const saved = live ? p : readTarget()
  const last = saved ? saved.owner + '#' + saved.number : ''
  const [user, setUser] = useState(!!saved?.user)
  const [path, setPath] = useState(last)
  const [result, setResult] = useState<ProjectSummary[]>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [auth, setAuth] = useState(false)
  const token = useRef<HTMLInputElement>(null)
  async function go(target?: Target, reset = false) {
    if (connecting) return
    try {
      setError('')
      const t = target || parseTarget(path, user)
      const secret = reset ? '' : token.current?.value.trim() || undefined
      if (token.current) token.current.value = ''
      if (await connect(t, secret)) close()
    } catch (e) {
      setError(message(e))
    }
  }
  async function list() {
    setError('')
    setResult(undefined)
    setBusy(true)
    setConnectError('')
    try {
      const t = path.includes('/') || path.includes('#') ? parseTarget(path, user) : {owner: path.trim(), user}
      if (!/^[a-z0-9-]+$/i.test(t.owner)) throw Error('Enter an organization or username.')
      setResult(await listProjects(t.owner, !!t.user))
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      title="Open project"
      width="large"
      onClose={() => {
        if (!connecting) close()
      }}
    >
      <div className="formStack">
        {native ? (
          <>
            <OwnerType
              user={user}
              set={(v) => {
                setUser(v)
                setResult(undefined)
              }}
            />
            <form
              className="formStack"
              onSubmit={(e) => {
                e.preventDefault()
                void go()
              }}
            >
              <label>
                Project URL or owner and number
                <input
                  autoFocus
                  className="input"
                  value={path}
                  onChange={(e) => {
                    setPath(e.target.value)
                    setResult(undefined)
                  }}
                  placeholder="owner#42"
                  required
                />
              </label>
              <div className="formActions">
                <Button type="button" loading={busy} disabled={connecting} onClick={list}>
                  List projects
                </Button>
                <span className="grow" />
                <Button type="submit" variant="primary" loading={connecting} disabled={connecting}>
                  Open project
                </Button>
              </div>
            </form>
            {result && (
              <div className="projectList">
                {!result.length && <p className="muted">No accessible projects.</p>}
                {result.map((t) => (
                  <button key={t.id} className="choice" onClick={() => go(t)} disabled={connecting}>
                    {t.public ? <ProjectIcon /> : <LockIcon />}
                    <span className="truncate">{t.title}</span>
                    <span className="muted">#{t.number}</span>
                    {t.closed && <Label>Closed</Label>}
                    <span className="grow" />
                    <ArrowRightIcon />
                  </button>
                ))}
              </div>
            )}
            <Failure text={error || connectError} />
            <button className="textLink" onClick={() => setAuth(!auth)}>
              {auth ? 'Hide connection settings' : 'Connection settings'}
            </button>
            {auth && (
              <div className="formStack">
                <div className="caption">
                  Project Desk uses GH_TOKEN, GITHUB_TOKEN or GitHub CLI. To switch accounts for this session,
                  enter a token with project or read:project access. Private repositories also require repository
                  access.
                </div>
                <input
                  className="input"
                  type="password"
                  autoComplete="off"
                  ref={token}
                  aria-label="Session token"
                  placeholder="Session token"
                />
                <div className="formActions">
                  <Button size="small" disabled={connecting} onClick={() => go(undefined, true)}>
                    Use default credential
                  </Button>
                  <Button size="small" disabled={connecting} onClick={() => go()}>
                    Connect with token
                  </Button>
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="muted">
            GitHub connections are available in the desktop app. This preview uses a local sample.
          </div>
        )}
        <div className="separator" />
        <div className="projectList">
          {native && saved && !live && (
            <button className="choice" disabled={connecting} onClick={() => go(saved)}>
              <MarkGithubIcon />
              Reopen {last}
            </button>
          )}
          {native && saved && (
            <button className="choice" onClick={() => openGitHub(urlFor(saved))}>
              <LinkExternalIcon />
              Open {last} on GitHub
            </button>
          )}
          <button
            className="choice"
            onClick={() => {
              showSample()
              close()
            }}
          >
            <ProjectIcon />
            Orbit <Label>Local sample</Label>
          </button>
          {native && (
            <button className="choice" disabled={connecting} onClick={() => setModal({type: 'newProject'})}>
              Create project on GitHub
            </button>
          )}
        </div>
      </div>
    </Dialog>
  )
}

function NewProject({kind, close}: {kind: 'newProject' | 'copy' | 'template'; close: () => void}) {
  const {p, connect, setError} = useDesk()
  const [name, setName] = useState(kind === 'newProject' ? '' : p.title + ' copy')
  const [owner, setOwner] = useState(p.id === 'demo' ? '' : p.owner),
    [user, setUser] = useState(!!p.user && kind !== 'template')
  const title = kind === 'newProject' ? 'Create project' : kind === 'copy' ? 'Make a copy' : 'Copy as template'
  const [created, setCreated] = useState<Target>()
  return (
    <Submit
      close={close}
      title={title}
      label={created ? 'Open project' : title}
      disabled={!name.trim() || !owner.trim()}
      submit={async () => {
        let target = created
        try {
          target ??= await newProject(
            owner.trim(),
            user,
            name.trim(),
            kind === 'newProject' ? undefined : p.id,
            kind === 'template',
          )
        } catch (e) {
          if (e instanceof PartialWriteError) {
            setError(e.message)
            return
          }
          throw e
        }
        setCreated(target)
        if (!(await connect(target)))
          throw Error('Project created at ' + urlFor(target) + '. Opening it failed. Try opening it again.')
      }}
    >
      {!created && (
        <>
          {kind !== 'template' && <OwnerType user={user} set={setUser} />}
          <label>
            Owner
            <input
              required
              className="input"
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              pattern="[A-Za-z0-9-]+"
            />
          </label>
          <label>
            Project name
            <input required className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <p className="muted">This creates a new {kind === 'template' ? 'template' : 'project'} on GitHub.</p>
        </>
      )}
    </Submit>
  )
}

function QuickSearch({close}: {close: () => void}) {
  const {p, openItem, setView, setPage, setModal, page, openAI} = useDesk()
  const [text, setText] = useState('')
  const [index, setIndex] = useState(0)
  const q = text.trim().toLowerCase()
  const commands = p.views
    .filter((v) => v.name.toLowerCase().includes(q))
    .map((v) => {
      const Icon = LayoutIcon[v.layout]
      return {id: v.id, icon: <Icon />, text: v.name, note: 'View', run: () => setView(v.id)}
    })
  if (page === 'project' && (q === 'ai' || (q.startsWith('ask') && 'ask ai'.startsWith(q))))
    commands.unshift({id: 'ask-ai', icon: <CommentAiIcon />, text: 'Ask AI', note: '⌘ J', run: openAI})
  if (q.startsWith('ai') && 'ai settings'.startsWith(q))
    commands.push({
      id: 'ai-settings',
      icon: <AiModelIcon />,
      text: 'AI settings',
      note: 'Account',
      run: () => setModal({type: 'aiSettings'}),
    })
  for (const i of p.items)
    if (
      !i.archived &&
      i.kind !== 'Redacted' &&
      `${i.repo?.nameWithOwner} ${i.title} #${i.number}`.toLowerCase().includes(q)
    ) {
      commands.push({
        id: i.id,
        icon: <ItemIcon item={i} />,
        text: i.title,
        note: i.number ? '#' + i.number : 'Draft',
        run: () => {
          setPage('project')
          openItem(i)
        },
      })
    }
  function choose(i: number) {
    if (commands[i]) {
      close()
      commands[i].run()
    }
  }
  return (
    <Dialog title="Find a view or item" onClose={close} width="xlarge">
      <div className="findProject">
        <div className="pickerSearch">
          <SearchIcon />
          <input
            autoFocus
            className="bare"
            value={text}
            aria-label="Search project"
            placeholder="Search titles, numbers and repositories"
            onChange={(e) => {
              setText(e.target.value)
              setIndex(0)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Enter') choose(index)
              if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault()
                const next = Math.max(0, Math.min(index + (e.key === 'ArrowUp' ? -1 : 1), commands.length - 1))
                setIndex(next)
                document.getElementById('match-' + next)?.scrollIntoView({block: 'nearest'})
              }
            }}
          />
        </div>
        <div className="options">
          {commands.map((cmd, i) => (
            <button
              key={cmd.id}
              className="choice"
              id={'match-' + i}
              aria-selected={index === i}
              onClick={() => choose(i)}
            >
              {cmd.icon}
              <span className="truncate grow">{cmd.text}</span>
              <span className="caption">{cmd.note}</span>
            </button>
          ))}
          {!commands.length && <div className="hint">No matching items or views.</div>}
        </div>
      </div>
    </Dialog>
  )
}
function Keys({close}: {close: () => void}) {
  return (
    <Dialog title="Keyboard shortcuts" onClose={close} width="large">
      <div className="shortcuts">
        {Object.entries({
          'Find a view or item': '⌘ K',
          'Toggle Ask AI': '⌘ J',
          'Filter this view': '/',
          'Open project': '⌘ O',
          'Refresh project': '⌘ R',
          'Add an item': 'Ctrl Space',
          'Navigate table': '← ↑ ↓ →',
          'Open item or edit field': 'Enter',
          'Edit title or field': 'F2',
          'Select a row': 'Shift Space',
          'Multi-select rows': 'Shift Click',
          'Copy cell or selected rows': '⌘ C',
          'Save view': '⌘ S',
          'Close menu or editor': 'Esc',
          'Keyboard shortcuts': '?',
        }).map(([label, key]) => (
          <div key={label}>
            <span>{label}</span>
            <kbd>{key}</kbd>
          </div>
        ))}
      </div>
    </Dialog>
  )
}
export function Dialogs() {
  const {modal, setModal, p, live, saveField} = useDesk()
  const close = () => setModal(undefined)
  switch (modal?.type) {
    case 'prompt':
      return <PromptBox prompt={modal.prompt} close={close} />
    case 'connection':
      return <Connection close={close} />
    case 'newProject':
    case 'copy':
    case 'template':
      return <NewProject kind={modal.type} close={close} />
    case 'quick':
      return <QuickSearch close={close} />
    case 'keys':
      return <Keys close={close} />
    case 'field':
      return (
        <FieldDialog
          live={live}
          project={p}
          field={modal.field}
          onClose={close}
          onSave={saveField}
          onDelete={(f) => saveField(f, false, true)}
        />
      )
    case 'add':
      return <AddItem context={modal.context} close={close} />
    case 'convert':
      return <ConvertDraft item={modal.item} close={close} />
    case 'update':
      return <StatusDialog status={modal.status} draft={modal.draft} close={close} />
    default:
      return null
  }
}
