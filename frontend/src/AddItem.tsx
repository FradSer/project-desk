import {useEffect, useState} from 'react'
import {SegmentedControl, Select, Spinner, TextInput} from '@primer/react'
import {CheckIcon, IssueDraftIcon, IssueOpenedIcon, SearchIcon} from '@primer/octicons-react'
import {addToProject, editRelationship, getItem, type AddContext} from './actions'
import {useDesk} from './desk'
import {findRepository, searchItems} from './githubRead'
import {convertDraft, PartialWriteError} from './githubWrite'
import type {Item, Project, Repo} from './model'
import {keyFor, repositoryOptions, message, remember, timestamp, toLink} from './project'
import {Failure, ItemIcon, Submit} from './ui'
import {MarkdownEditor} from './ProjectPanels'
import './add-item.css'

type Match = Awaited<ReturnType<typeof searchItems>>[number]
type Mode = 'draft' | 'issue' | 'existing'
const reference = /^(?:https:\/\/github\.com\/)?([\w.-]+\/[\w.-]+)(?:#|\/(?:issues|pull)\/)(\d+)(?:[/?#].*)?$/i
const modes = {
  draft: {name: 'Draft issue', icon: IssueDraftIcon},
  issue: {name: 'New issue', icon: IssueOpenedIcon},
  existing: {name: 'Existing item', icon: SearchIcon},
}

function useRepository(parent?: Item) {
  const {p, live, base} = useDesk()
  const {repos, defaultRepo} = repositoryOptions(p)
  const [choice, setChoice] = useState<string>()
  const id = choice ?? parent?.repo?.id ?? defaultRepo?.id ?? ''
  const [custom, setCustom] = useState('')
  const selected = repos.find((r) => r.id === id)
  const resolve = async () => {
    const repo = selected ?? (live && custom.trim() ? await findRepository(custom) : undefined)
    if (!repo) throw Error('Choose a repository.')
    if (choice !== undefined) remember(base + ':repository', repo.id)
    return repo
  }
  const control = (
    <div className="add-repository">
      <label>
        Repository
        <Select block value={id} onChange={(e) => setChoice(e.target.value)}>
          {repos.map((r) => (
            <Select.Option key={r.id} value={r.id}>
              {r.nameWithOwner}
            </Select.Option>
          ))}
          {live && <Select.Option value="">Other repository…</Select.Option>}
        </Select>
      </label>
      {!id && live && (
        <TextInput
          block
          required
          aria-label="Repository name"
          placeholder="owner/repository"
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
        />
      )}
    </div>
  )
  return {repos, resolve, control, valid: !!selected || (live && !!custom.trim())}
}

function projectIssues(p: Project): Match[] {
  return p.items.flatMap((i) =>
    i.kind === 'Issue' && i.repo && !i.archived ? [{...toLink(i), repo: i.repo, kind: i.kind}] : [],
  )
}

// A few independent fixtures let the sample workspace exercise membership without network access.
function sampleMatches(p: Project, repos: Repo[]): Match[] {
  if (!repos.length) return []
  const titles = [
    'Add keyboard navigation to the inbox',
    'Document workspace roles',
    'Fix retry timing after reconnecting',
  ]
  const number = Math.max(200, ...p.items.map((i) => i.number ?? 0))
  return titles.map((title, i) => ({
    id: 'sample-match-' + i,
    kind: i === 2 ? 'PullRequest' : 'Issue',
    state: 'OPEN',
    title,
    url: '',
    repo: repos[i % repos.length],
    number: number + i + 1,
  }))
}

function Existing({
  parent,
  repos,
  query,
  selected,
  choose,
  onQuery,
}: {
  parent?: Item
  repos: Repo[]
  query: string
  selected?: Match
  choose: (item?: Match) => void
  onQuery: (query: string) => void
}) {
  const {p, live} = useDesk()
  const [scope, setScope] = useState(parent?.repo?.nameWithOwner ?? '')
  const [results, setResults] = useState<{key: string; rows?: Match[]; error?: string}>()
  const text = query.trim()
  const number = text.match(/^#?(\d+)$/)?.[1]
  const repository = number && !scope && repos.length === 1 ? repos[0].nameWithOwner : scope
  const exact = text.match(reference)
  const key =
    !live || !text || (number && !repository)
      ? ''
      : exact
        ? text
        : number
          ? repository + '#' + number
          : [repository && 'repo:' + repository, parent && 'is:issue', text].filter(Boolean).join(' ')

  useEffect(() => {
    if (!key) return
    let active = true
    const timer = setTimeout(() => {
      searchItems(key).then(
        (rows) => {
          if (active) setResults({key, rows})
        },
        (error) => {
          if (active) setResults({key, error: message(error)})
        },
      )
    }, 300)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [key])

  const members = new Map(p.items.map((i) => [i.contentId, i]))
  const local = key ? [] : parent ? projectIssues(p) : live ? [] : sampleMatches(p, repos)
  const rows = key
    ? results?.key === key
      ? (results.rows ?? [])
      : []
    : local.filter(
        (row) =>
          (exact || !repository || row.repo.nameWithOwner === repository) &&
          (exact
            ? row.repo.nameWithOwner.toLowerCase() === exact[1].toLowerCase() && row.number === Number(exact[2])
            : number
              ? row.number === Number(number)
              : (row.title + ' ' + row.repo.nameWithOwner).toLowerCase().includes(text.toLowerCase())),
      )
  const selectables = rows.filter((r) => !parent || (r.kind === 'Issue' && r.id !== parent.contentId))
  const unavailable = (row: Match) => {
    const member = members.get(row.id)
    return parent
      ? member?.parent && 'Already has a parent'
      : member && (member.archived ? 'Archived' : 'Already in project')
  }
  const loading = !!key && results?.key !== key
  const needsRepo = number && !repository
  return (
    <>
      <div className="add-search">
        <Select
          aria-label="Search repository"
          value={scope}
          onChange={(e) => {
            setScope(e.target.value)
            choose()
          }}
        >
          <Select.Option value="">All repositories</Select.Option>
          {repos.map((r) => (
            <Select.Option key={r.id} value={r.nameWithOwner}>
              {r.nameWithOwner}
            </Select.Option>
          ))}
        </Select>
        <TextInput
          autoFocus
          block
          leadingVisual={SearchIcon}
          aria-label="Find an existing item"
          placeholder={parent ? 'Search issues or paste a URL' : 'Search or paste an issue or PR URL'}
          value={query}
          onChange={(e) => {
            choose()
            onQuery(e.target.value)
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
            e.preventDefault()
            if (!needsRepo) choose(selectables.find((row) => !unavailable(row)))
          }}
        />
      </div>
      {key && results?.key === key && results.error ? (
        <Failure text={results.error} />
      ) : (
        <div className="add-results" aria-label="Existing items" role="group" aria-busy={loading}>
          {loading ? (
            <div className="add-hint">
              <Spinner size="small" /> Searching…
            </div>
          ) : needsRepo ? (
            <div className="add-hint">Choose a repository or enter owner/repository#{number}.</div>
          ) : !selectables.length ? (
            <div className="add-hint">
              {live && !text && !parent ? 'Enter keywords, a URL or owner/repository#123.' : 'No matching items.'}
            </div>
          ) : (
            selectables.map((row) => {
              const member = members.get(row.id)
              const reason = unavailable(row)
              return (
                <button
                  type="button"
                  key={row.id}
                  className="plain add-result"
                  disabled={!!reason}
                  onClick={() => choose(row)}
                  aria-pressed={row.id === selected?.id}
                >
                  <ItemIcon item={row} />
                  <span className="grow">
                    <span className="truncate">{row.title}</span>
                    <span className="muted">
                      {row.repo.nameWithOwner}#{member?.number ?? row.number}
                    </span>
                  </span>
                  {reason && <span className="muted">{reason}</span>}
                  {selected?.id === row.id && <CheckIcon />}
                </button>
              )
            })
          )}
        </div>
      )}
    </>
  )
}

export function AddItem({context, close}: {context: AddContext; close: () => void}) {
  const {p, view, commit, writing, setNotice, base} = useDesk()
  const {parent, initial, issueDraft} = context
  const repo = useRepository(parent)
  const choices: Mode[] = parent ? ['issue', 'existing'] : ['draft', 'issue', 'existing']
  const seed = issueDraft?.title ?? context.title ?? ''
  const existing =
    context.mode === 'existing' || (!context.mode && (reference.test(seed) || /^#\d+$/.test(seed)))
  const [mode, setMode] = useState<Mode>(
    existing
      ? 'existing'
      : parent || context.mode === 'issue' || (!context.mode && initial?.some((c) => c.field.isIssueField))
        ? 'issue'
        : 'draft',
  )
  const [title, setTitle] = useState(existing ? '' : seed)
  const [body, setBody] = useState(issueDraft?.body ?? '')
  const [query, setQuery] = useState(existing ? seed : '')
  const [selected, choose] = useState<Match>()
  const label =
    mode === 'draft'
      ? 'Create draft'
      : mode === 'existing'
        ? parent
          ? 'Link issue'
          : 'Add item'
        : parent
          ? 'Create sub-issue'
          : 'Create issue'
  const valid = mode === 'existing' ? !!selected : !!title.trim() && (mode === 'draft' || repo.valid)

  async function submit() {
    try {
      await commit(
        async (project, remote) => {
          if (keyFor(project) !== base) throw Error('The project or account changed. Open the editor again.')
          if (mode === 'existing') {
            if (!selected) throw Error('Choose an item.')
            if (parent) return editRelationship(parent.id, selected.id, true)(project, remote)
            const input = {contentId: selected.id, title: selected.title, repoId: selected.repo.id}
            await addToProject(input, view, initial, selected.kind)(project, remote)
            if (!remote) project.items.find((i) => i.contentId === selected.id)!.number = selected.number
            return
          }
          const repoId = mode === 'issue' ? (await repo.resolve()).id : undefined
          const issue = parent ? getItem(project, parent.id) : undefined
          return addToProject(
            {title: title.trim(), body, repoId, parentId: issue?.contentId},
            // The issue editor only previews the repository, title and body.
            issueDraft ? {...view, filter: ''} : view,
            initial,
          )(project, remote)
        },
        {forceRefresh: true, refreshFirst: !!issueDraft},
      )
    } catch (error) {
      // The workspace displays the partial result and refreshes. A second submit could create a duplicate issue.
      if (error instanceof PartialWriteError) return
      throw error
    }
    setNotice(parent ? 'Sub-issue added' : 'Item added')
  }

  return (
    <Submit
      wide
      title={parent ? 'Add sub-issue' : issueDraft && mode === 'issue' ? 'Review issue' : 'Add item'}
      close={close}
      submit={submit}
      label={label}
      disabled={!valid || !p.canUpdate || writing}
    >
      {parent && (
        <div className="inline">
          <ItemIcon item={parent} />
          <strong className="truncate">{parent.title}</strong>
          <span className="muted">#{parent.number}</span>
        </div>
      )}
      <SegmentedControl
        aria-label="Item type"
        fullWidth
        onChange={(i) => {
          if (!writing) {
            choose(undefined)
            setMode(choices[i])
          }
        }}
      >
        {choices.map((m) => (
          <SegmentedControl.Button key={m} selected={mode === m} leadingVisual={modes[m].icon}>
            {parent && m === 'existing' ? 'Existing issue' : modes[m].name}
          </SegmentedControl.Button>
        ))}
      </SegmentedControl>
      {mode === 'existing' ? (
        <Existing
          parent={parent}
          repos={repo.repos}
          query={query}
          onQuery={setQuery}
          selected={selected}
          choose={choose}
        />
      ) : (
        <>
          {mode === 'issue' && repo.control}
          <label className="add-input">
            Title
            <TextInput
              block
              autoFocus
              required
              value={title}
              placeholder="Add a title"
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <MarkdownEditor label="Description" value={body} change={setBody} rows={6} disabled={writing} />
        </>
      )}
      {!(parent && mode === 'existing') &&
        initial?.map(({field, value}) => {
          const skip =
            field.isIssueField && (mode === 'draft' || (mode === 'existing' && selected?.kind === 'PullRequest'))
          const label =
            value == null
              ? 'None'
              : field.options
                ? String(value)
                    .split(',')
                    .map((id) => field.options?.find((o) => o.id === id)?.name ?? id)
                    .join(', ')
                : value
          return (
            <span key={field.id} className="inline muted">
              {skip ? field.name + ' only applies to issues.' : field.name + ' · ' + label}
            </span>
          )
        })}
    </Submit>
  )
}

export function ConvertDraft({item, close}: {item: Item; close: () => void}) {
  const {p, commit, writing, setNotice} = useDesk()
  const repo = useRepository()
  async function submit() {
    await commit(
      async (project, remote) => {
        const current = getItem(project, item.id)
        if (current.kind !== 'DraftIssue') throw Error('This draft has already been converted.')
        const target = await repo.resolve()
        if (remote) return convertDraft(current, target.id)
        current.kind = 'Issue'
        current.repo = target
        current.number = Math.max(0, ...project.items.map((i) => i.number ?? 0)) + 1
        current.updatedAt = timestamp()
      },
      {forceRefresh: true},
    )
    setNotice('Draft converted to an issue')
  }
  return (
    <Submit
      title="Convert draft to issue"
      label="Convert to issue"
      close={close}
      submit={submit}
      disabled={!repo.valid || !p.canUpdate || writing}
    >
      <div className="inline">
        <ItemIcon item={item} />
        <strong>{item.title}</strong>
      </div>
      {repo.control}
      <span className="muted">The new issue will be visible to people with access to the repository.</span>
    </Submit>
  )
}
