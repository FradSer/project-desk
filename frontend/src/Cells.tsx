import {useState, type ReactNode} from 'react'
import {Button, ProgressBar} from '@primer/react'
import {
  CheckIcon,
  ChevronDownIcon,
  DashIcon,
  LockIcon,
  PencilIcon,
  RepoIcon,
  SearchIcon,
  TriangleDownIcon,
  XIcon,
} from '@primer/octicons-react'
import type {Choices, Field, Item, IssueEdit, Link, Option, Project} from './model'
import {useDesk, type Picker} from './desk'
import {anchorAt, Busy, Face, Failure, Floating, ItemIcon, Pill, useResource} from './ui'
import {choicesIn, distinct, editable, humanDate, message, valuesFor} from './project'
import {displayValues} from './filters'
import {choices} from './githubRead'
import {mergeSelection} from './githubWrite'
import {editContent, getItem, updateItems} from './actions'

function ItemLink({link, parent = false}: {link: Link; parent?: boolean}) {
  const {p, openItem} = useDesk()
  const item = p.items.find((i) => i.contentId === link.id)
  const label = parent ? (
    '#' + link.number + ' ' + link.title
  ) : (
    <>
      <ItemIcon item={{kind: 'PullRequest', state: link.state}} size={14} />#{link.number}
    </>
  )
  const attrs = {className: parent ? 'textLink truncate' : 'linked', title: link.title}
  if (item && item.kind !== 'Redacted')
    return (
      <button
        {...attrs}
        onClick={(e) => {
          e.stopPropagation()
          openItem(item)
        }}
      >
        {label}
      </button>
    )
  return link.url ? (
    <a {...attrs} href={link.url} target="_blank" rel="noreferrer">
      {label}
    </a>
  ) : (
    <span className="truncate">{label}</span>
  )
}

export function CellValue({item: i, field: f, project: p}: {item: Item; field: Field; project: Project}) {
  const {name} = f
  if (name === 'Repository' && i.repo) {
    const {isPrivate, nameWithOwner} = i.repo
    const label = (
      <>
        {isPrivate ? <LockIcon /> : <RepoIcon />}
        <span className="truncate">{nameWithOwner}</span>
      </>
    )
    return p.id === 'demo' ? (
      <span className="inline muted truncate">{label}</span>
    ) : (
      <a
        className="inline muted truncate"
        href={'https://github.com/' + nameWithOwner}
        target="_blank"
        rel="noreferrer"
        title={nameWithOwner}
      >
        {label}
      </a>
    )
  }
  if (name === 'Assignees')
    return (
      <>
        {i.assignees.map((a) => (
          <span className="inline" key={a.id}>
            <Face who={a} />
            {a.login}
          </span>
        ))}
      </>
    )
  if (name === 'Labels')
    return (
      <>
        {i.labels.map((l) => (
          <Pill key={l.id} option={l} />
        ))}
      </>
    )
  if (name === 'Type') return i.issueType ? <Pill option={i.issueType} /> : null
  if (name === 'Linked pull requests')
    return (
      <>
        {i.linked.map((l) => (
          <ItemLink key={l.id} link={l} />
        ))}
      </>
    )
  if (name === 'Parent issue') return i.parent ? <ItemLink link={i.parent} parent /> : null
  if (name === 'Sub-issues progress') {
    const prog = i.progress
    if (!prog?.total) return null
    const percent = Math.round((prog.completed / prog.total) * 100)
    return (
      <span className="subProgress">
        <span>
          {prog.completed}/{prog.total}
        </span>
        <ProgressBar
          progress={percent}
          aria-label={`${prog.completed} of ${prog.total} sub-issues completed`}
          barSize="small"
        />
        {percent}%
      </span>
    )
  }
  const value = i.values[f.id]
  if (f.options && value != null)
    return (
      <>
        {String(value)
          .split(',')
          .map((id) => {
            const opt = f.options!.find((o) => o.id === id)
            return opt ? <Pill key={id} option={opt} /> : null
          })}
      </>
    )
  const text = displayValues(i, f.name, p.fields).join(', ')
  return text ? (
    <span className="truncate" title={text}>
      {['DATE', 'CREATED', 'UPDATED', 'CLOSED'].includes(f.type) ? humanDate(text) : text}
    </span>
  ) : null
}

export function FieldCell({item, field, sidebar = false}: {item: Item; field: Field; sidebar?: boolean}) {
  const {p, edit, writing} = useDesk()
  const allowed = p.canUpdate && editable(field, item)
  const content = <CellValue item={item} field={field} project={p} />
  const display = displayValues(item, field.name, p.fields).join(', ')
  if (!allowed) return <div className="fieldContent">{sidebar && !display ? 'None' : content}</div>
  const isText = ['NUMBER', 'TEXT', 'DATE'].includes(field.type)
  return (
    <button
      type="button"
      className={'plain fieldControl' + (isText ? ' scalar' : '')}
      disabled={writing}
      aria-label={`Edit ${field.name} for ${item.title}${display ? ', ' + display : ''}`}
      onClick={(e) => edit(anchorAt(e.currentTarget), field, item.id)}
    >
      <span className="fieldContent">{sidebar && !display ? 'None' : content}</span>
      {sidebar ? (
        <ChevronDownIcon size={12} />
      ) : isText ? (
        <PencilIcon size={14} />
      ) : (
        <TriangleDownIcon size={12} />
      )}
    </button>
  )
}

const builtIn = ['Labels', 'Assignees', 'Type', 'Milestone']
const scalarTypes = ['DATE', 'NUMBER', 'TEXT']
async function optionsFor(p: Project, i: Item, field: Field, live: boolean) {
  if (!builtIn.includes(field.name)) return null
  if (!live) return choicesIn(p)
  if (!i.repo) return {assignees: choicesIn(p).assignees, labels: [], issueTypes: [], milestones: []}
  const src = await choices(i.repo)
  return {
    assignees: distinct([...src.assignees, ...i.assignees]),
    labels: distinct([...src.labels, ...i.labels]),
    milestones: distinct([...src.milestones, ...(i.milestone ? [i.milestone] : [])]),
    issueTypes: distinct([...src.issueTypes, ...(i.issueType ? [i.issueType] : [])]),
  }
}
function getChoices(f: Field, i: Item, c?: Choices | null): [Option[], string[]] {
  switch (f.name) {
    case 'Assignees':
      return [valuesFor(c?.assignees ?? []), i.assignees.map((o) => o.id)]
    case 'Labels':
      return [c?.labels ?? [], i.labels.map((o) => o.id)]
    case 'Type':
      return [c?.issueTypes ?? [], i.issueType ? [i.issueType.id] : []]
    case 'Milestone':
      return [c?.milestones ?? [], i.milestone ? [i.milestone.id] : []]
    default:
      return [
        f.options ?? [],
        String(i.values[f.id] ?? '')
          .split(',')
          .filter(Boolean),
      ]
  }
}
export function cellSelection(items: Item[], field: Field) {
  const raw = (i: Item) => String(i.values[field.id] ?? '')
  const first = raw(items[0])
  const text = items.every((i) => raw(i) === first) ? first : undefined
  const picked: string[] = [],
    mixed: string[] = []
  if (!scalarTypes.includes(field.type)) {
    const counts = new Map<string, number>()
    for (const item of items)
      for (const id of getChoices(field, item)[1]) counts.set(id, (counts.get(id) ?? 0) + 1)
    for (const [id, count] of counts) (count === items.length ? picked : mixed).push(id)
  }
  return {text, picked, mixed}
}

// A multi-select mutation replaces the entire list. Apply only explicit toggles to each current row.
export function editMultiSelect(
  ids: string[],
  field: Field,
  original: ReturnType<typeof cellSelection>,
  picked: string[],
  mixed: string[],
) {
  const added = picked.filter((id) => !original.picked.includes(id))
  const removed = [...original.picked, ...original.mixed].filter(
    (id) => !picked.includes(id) && !mixed.includes(id),
  )
  return updateItems(ids, [
    {field, value: (item) => mergeSelection(getChoices(field, item)[1], removed, added).join(',') || null},
  ])
}

export function CellEditor({picker: {field: f, ids, anchor}, close}: {picker: Picker; close: () => void}) {
  const {p, live, commit, fieldDialog} = useDesk()
  const item = p.items.find((i) => i.id === ids[0])!
  const {data, error: loadError} = useResource(() => optionsFor(p, item, f, live), f.id + item.id)
  const [opts] = getChoices(f, item, data)
  const multi = f.type === 'MULTI_SELECT' || f.name === 'Labels' || f.name === 'Assignees'
  const [original] = useState(() => {
    const targets = new Set(ids)
    return cellSelection(
      p.items.filter((i) => targets.has(i.id)),
      f,
    )
  })
  const [picked, setPicked] = useState(original.picked)
  const [mixed, setMixed] = useState(original.mixed)
  const [text, setText] = useState(original.text ?? '')
  const [search, setSearch] = useState(''),
    [error, setError] = useState(''),
    [pending, setPending] = useState(false)
  const isScalar = scalarTypes.includes(f.type)
  const canSubmit = ids.length === 1 || text !== (original.text ?? '')
  const matches = opts.filter((o) => o.name.toLowerCase().includes(search.toLowerCase()))
  async function save(values: string[]) {
    if (pending) return
    setPending(true)
    setError('')
    try {
      if (data && multi) {
        await commit((project, remote) => {
          const current = getItem(project, item.id)
          const next = mergeSelection(getChoices(f, current)[1], original.picked, values)
          const patch = f.name === 'Assignees' ? {assigneeIds: next} : {labelIds: next}
          return editContent(item.id, patch, {
            ...data,
            assignees: distinct([...current.assignees, ...data.assignees]),
            labels: distinct([...current.labels, ...data.labels]),
          })(project, remote)
        })
      } else if (data) {
        const patch: IssueEdit =
          f.name === 'Milestone' ? {milestoneId: values[0] || null} : {issueTypeId: values[0] || null}
        await commit(editContent(item.id, patch, data))
      } else if (f.type === 'MULTI_SELECT') {
        await commit(editMultiSelect(ids, f, original, values, mixed))
      } else {
        const value = values.join(',') || null
        if (f.type === 'NUMBER' && value !== null && !Number.isFinite(Number(value)))
          throw Error('Enter a valid number.')
        await commit(updateItems(ids, [{field: f, value}]))
      }
      close()
      anchor.focus.focus({preventScroll: true})
    } catch (e) {
      setError(message(e))
    } finally {
      setPending(false)
    }
  }
  function choose(id: string) {
    if (!multi) return void save([id])
    setMixed((old) => old.filter((o) => o !== id))
    setPicked((old) => (old.includes(id) ? old.filter((o) => o !== id) : [...old, id]))
  }
  let body: ReactNode
  if (isScalar)
    body = (
      <form
        className="scalarForm"
        onSubmit={(e) => {
          e.preventDefault()
          if (canSubmit) void save([text])
        }}
      >
        {original.text === undefined && (
          <div className="hint">Multiple values. Enter a value to set all items.</div>
        )}
        {f.type === 'TEXT' ? (
          <textarea
            autoFocus
            className="input"
            aria-label={f.name}
            rows={4}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                e.currentTarget.form?.requestSubmit()
              }
            }}
          />
        ) : (
          <input
            className="input"
            autoFocus
            aria-label={f.name}
            type={f.type === 'DATE' ? 'date' : 'number'}
            step="any"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        )}
        <div className="formActions">
          <Button type="button" disabled={pending} variant="invisible" size="small" onClick={() => save([])}>
            Clear
          </Button>
          <Button size="small" loading={pending} disabled={!canSubmit} type="submit" variant="primary">
            Save
          </Button>
        </div>
      </form>
    )
  else if (loadError) body = <Failure text={loadError} />
  else if (builtIn.includes(f.name) && !data) body = <Busy text="Loading options…" />
  else
    body = (
      <>
        <div className="pickerSearch">
          <SearchIcon />
          <input
            autoFocus
            className="bare"
            type="text"
            placeholder={`Filter ${f.name.toLowerCase()}`}
            aria-label={`Filter ${f.name} options`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && matches[0]) choose(matches[0].id)
            }}
          />
        </div>
        {mixed.length > 0 && <div className="hint">A dash means some items have this value.</div>}
        <div className="options" role="listbox" aria-label={f.name} aria-multiselectable={multi}>
          {matches.map((o) => {
            const actor = f.name === 'Assignees' ? data?.assignees.find((a) => a.id === o.id) : undefined
            return (
              <button
                className="choice"
                disabled={pending}
                key={o.id}
                role="option"
                aria-selected={picked.includes(o.id)}
                aria-label={mixed.includes(o.id) ? o.name + ' (some items)' : undefined}
                onClick={() => choose(o.id)}
              >
                <span className="tick">
                  {mixed.includes(o.id) ? <DashIcon /> : picked.includes(o.id) && <CheckIcon />}
                </span>
                {actor ? (
                  <>
                    <Face who={actor} />
                    {o.name}
                  </>
                ) : o.color ? (
                  <Pill option={o} />
                ) : (
                  o.name
                )}
                {o.startDate && <span className="muted">{humanDate(o.startDate)}</span>}
              </button>
            )
          })}
          {!matches.length && <div className="hint">No options found</div>}
        </div>
        <div className="pickerBottom">
          <Button
            variant="invisible"
            size="small"
            onClick={() => {
              if (!multi) return void save([])
              setMixed([])
              setPicked([])
            }}
            disabled={pending}
          >
            Clear
          </Button>
          {multi ? (
            <Button variant="primary" size="small" loading={pending} onClick={() => save(picked)}>
              Apply
            </Button>
          ) : (
            !data &&
            !f.isIssueField && (
              <Button
                size="small"
                variant="invisible"
                onClick={() => {
                  close()
                  fieldDialog(f)
                }}
              >
                Edit options
              </Button>
            )
          )}
        </div>
      </>
    )
  return (
    <Floating anchor={anchor} close={close} label={`Set ${f.name}`} width={isScalar ? 340 : 284}>
      <div className="popupHead">
        <strong>
          {f.name}
          {ids.length > 1 ? ` · ${ids.length} items` : ''}
        </strong>
        <button onClick={close} className="iconPlain" aria-label="Close">
          <XIcon />
        </button>
      </div>
      {body}
      {error && <Failure text={error} />}
    </Floating>
  )
}
