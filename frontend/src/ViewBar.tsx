import {useEffect, useRef, useState, type ReactNode} from 'react'
import {Button, CounterLabel, IconButton, ToggleSwitch} from '@primer/react'
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ColumnsIcon,
  CopyIcon,
  DownloadIcon,
  FilterIcon,
  GearIcon,
  GraphIcon,
  NumberIcon,
  PencilIcon,
  PlusIcon,
  RowsIcon,
  SearchIcon,
  SortAscIcon,
  SortDescIcon,
  TableIcon,
  TrashIcon,
  XCircleFillIcon,
  XIcon,
} from '@primer/octicons-react'
import {useDesk} from './desk'
import {displayValues, fieldQualifier, groupItems} from './filters'
import {layouts, qualifier} from './project'
import {Floating, LayoutIcon, Menu, type Anchor} from './ui'
import type {Layout} from './model'

export function ViewTabs() {
  const {
    p,
    view,
    setView,
    askView,
    saveView,
    removeView,
    prompt,
    chartFor,
    exportData,
    reorder,
    handle,
    live,
    copy,
  } = useDesk()
  const active = useRef<HTMLDivElement>(null)
  const index = p.views.findIndex((v) => v.id === view.id)
  useEffect(() => {
    active.current?.scrollIntoView({block: 'nearest', inline: 'nearest'})
  }, [view.id])
  return (
    <div className="viewsBar">
      <div
        className="viewsStrip"
        role="tablist"
        aria-label="Project views"
        onKeyDown={(e) => {
          if (
            !['ArrowLeft', 'ArrowRight'].includes(e.key) ||
            !(e.target as HTMLElement).matches('[role=tab]')
          )
            return
          const next = (index + p.views.length + (e.key === 'ArrowRight' ? 1 : -1)) % p.views.length
          e.preventDefault()
          setView(p.views[next].id)
          requestAnimationFrame(() => active.current?.querySelector('button')?.focus())
        }}
      >
        {p.views.map((v, j) => {
          const selected = v.id === view.id,
            Icon = LayoutIcon[selected ? view.layout : v.layout] || TableIcon
          return (
            <div
              key={v.id}
              ref={selected ? active : undefined}
              className={'viewTab' + (selected ? ' current' : '')}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData('application/x-desk-tab', String(j))
                e.dataTransfer.effectAllowed = 'move'
              }}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes('application/x-desk-tab')) e.preventDefault()
              }}
              onDrop={(e) => {
                const from = e.dataTransfer.getData('application/x-desk-tab')
                if (from !== '') {
                  e.preventDefault()
                  reorder(+from, j)
                }
              }}
            >
              <button
                className="plain inline"
                role="tab"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                onClick={() => setView(v.id)}
              >
                <Icon />
                <span className="truncate" title={v.name}>
                  {v.name}
                </span>
              </button>
              {selected && (
                <Menu
                  label={'View options for ' + v.name}
                  align="start"
                  anchor={
                    <button className="plain tabCaret" aria-label={'View options for ' + v.name}>
                      <ChevronDownIcon size={12} />
                    </button>
                  }
                  items={[
                    p.canUpdate && {
                      label: 'Rename view',
                      icon: <PencilIcon />,
                      run: () =>
                        prompt({title: 'Rename view', label: 'Rename', input: v.name, accept: saveView}),
                    },
                    {
                      label: 'Move left',
                      icon: <ArrowLeftIcon />,
                      disabled: !index,
                      run: () => reorder(index, index - 1),
                      keyHint: live ? 'Local' : '',
                    },
                    {
                      label: 'Move right',
                      icon: <ArrowRightIcon />,
                      disabled: index === p.views.length - 1,
                      run: () => reorder(index, index + 1),
                      keyHint: live ? 'Local' : '',
                    },
                    p.canUpdate && {
                      label: 'Duplicate view',
                      icon: <CopyIcon />,
                      run: () => askView(view.layout, true),
                    },
                    p.canUpdate && {
                      label: 'Delete view',
                      icon: <TrashIcon />,
                      danger: true,
                      disabled: p.views.length === 1,
                      run: removeView,
                    },
                    'divider',
                    live && {
                      label: 'Copy link to view',
                      icon: <CopyIcon />,
                      run: () => copy(p.url + '/views/' + v.number),
                    },
                    {label: 'Generate chart', icon: <GraphIcon />, run: () => chartFor(view)},
                    {label: 'Export view data', icon: <DownloadIcon />, run: () => handle(exportData)},
                  ]}
                />
              )}
            </div>
          )
        })}
      </div>
      {p.canUpdate && (
        <Menu
          label="New view"
          align="start"
          anchor={
            <button className="plain inline newView" aria-label="New view" title="New view">
              <PlusIcon />
              <span>New view</span>
            </button>
          }
          items={(Object.keys(layouts) as Layout[]).map((l) => {
            const Icon = LayoutIcon[l]
            return {label: layouts[l], icon: <Icon />, run: () => askView(l)}
          })}
        />
      )}
    </div>
  )
}

const fieldIcon: Record<string, ReactNode> = {
  fields: <ColumnsIcon />,
  group: <RowsIcon />,
  column: <ColumnsIcon />,
  sort: <SortAscIcon />,
  slice: <FilterIcon />,
  sum: <NumberIcon />,
}
export type ViewPopup = {anchor: Anchor; mode: 'fields' | 'main'}
type OptionKey = 'fields' | 'group' | 'column' | 'sort' | 'slice' | 'sum'
export function ViewOptions({popup, close}: {popup: ViewPopup; close: () => void}) {
  const {view, p, patch, fieldDialog, live} = useDesk()
  const [section, setSection] = useState<OptionKey | undefined>(
    popup.mode === 'fields' ? 'fields' : undefined,
  )
  const [query, setQuery] = useState('')
  const isBoard = view.layout === 'BOARD_LAYOUT'
  const labels = {
    fields: 'Fields',
    group: isBoard ? 'Swimlanes' : 'Group by',
    column: 'Column by',
    sort: 'Sort by',
    slice: 'Slice by',
    sum: 'Field sum',
  }
  const summary = {
    fields: view.fields.join(', '),
    group: view.group || 'none',
    column: view.column || 'Status',
    sort: view.sort.map((s) => s.field + (s.direction === 'DESC' ? ' ↓' : ' ↑')).join(', ') || 'manual',
    slice: view.slice || 'none',
    sum: view.sum || 'Count',
  }
  const available = p.fields.filter((f) => {
    if (!f.name.toLowerCase().includes(query.toLowerCase())) return false
    if (section === 'sum') return f.type === 'NUMBER'
    if (section === 'column') return ['SINGLE_SELECT', 'ITERATION'].includes(f.type)
    if (section === 'slice')
      return !['Title', 'Linked pull requests', 'Sub-issues progress', 'Reviewers'].includes(f.name)
    if (section === 'group')
      return ![
        'Title',
        'Labels',
        'Linked pull requests',
        'Sub-issues progress',
        'Reviewers',
        isBoard ? view.column || 'Status' : '',
      ].includes(f.name)
    return true
  })
  const options: OptionKey[] = isBoard
    ? ['fields', 'column', 'group', 'sort', 'sum', 'slice']
    : ['fields', 'group', 'sort', 'slice']
  function open(key?: OptionKey) {
    setSection(key)
    setQuery('')
  }
  function choose(name: string) {
    if (!section) return
    if (section === 'fields') {
      if (name !== 'Title')
        patch({
          fields: view.fields.includes(name) ? view.fields.filter((n) => n !== name) : [...view.fields, name],
        })
    } else if (section === 'sort') {
      const old = view.sort.find((s) => s.field === name)
      if (!name) patch({sort: []})
      else if (!old) patch({sort: [...view.sort, {field: name, direction: 'ASC'}]})
      else
        patch({
          sort:
            old.direction === 'ASC'
              ? view.sort.map((s) => (s.field === name ? {...s, direction: 'DESC'} : s))
              : view.sort.filter((s) => s.field !== name),
        })
    } else if (section === 'column') {
      if (name !== (view.column || 'Status'))
        patch({column: name, group: view.group === name ? undefined : view.group, hidden: [], limits: {}})
      open()
    } else {
      patch({[section]: name || undefined})
      open()
    }
  }
  function entry(name: string, label: string) {
    if (!section) return
    const sort = section === 'sort' ? view.sort.find((s) => s.field === name) : undefined
    const checked =
      section === 'fields'
        ? view.fields.includes(name)
        : section === 'sort'
          ? name
            ? !!sort
            : !view.sort.length
          : (view[section] || (section === 'column' ? 'Status' : '')) === name
    const option = p.fields.find((f) => f.name === name)
    return (
      <button
        className="choice"
        key={label}
        role="menuitemcheckbox"
        aria-checked={checked}
        disabled={section === 'fields' && name === 'Title'}
        onClick={() => choose(name)}
      >
        <span className="tick">{checked && <CheckIcon />}</span>
        <span className="grow truncate">{label}</span>
        {sort && (sort.direction === 'ASC' ? <SortAscIcon /> : <SortDescIcon />)}
        {section === 'fields' && option?.isIssueField && <span className="caption">Issue</span>}
      </button>
    )
  }
  return (
    <Floating anchor={popup.anchor} align="end" close={close} width={316} label="View options">
      {!section ? (
        <div className="viewOptions">
          <div className="layoutGroup">
            {(Object.keys(layouts) as Layout[]).map((layout) => {
              const Icon = LayoutIcon[layout]
              return (
                <button
                  className="plain"
                  key={layout}
                  aria-pressed={view.layout === layout}
                  onClick={() => patch({layout})}
                >
                  <Icon />
                  {layouts[layout]}
                </button>
              )
            })}
          </div>
          <div className="separator" />
          {options.map((o) => (
            <button key={o} className="choice configEntry" onClick={() => open(o)}>
              {fieldIcon[o]}
              <span>{labels[o]}</span>
              <span className="grow truncate">{summary[o]}</span>
              <ChevronRightIcon size={12} />
            </button>
          ))}
          {view.layout === 'TABLE_LAYOUT' && (
            <>
              <div className="separator" />
              <div className="configToggle">
                <span id="hierarchy">Show hierarchy</span>
                <ToggleSwitch
                  aria-labelledby="hierarchy"
                  size="small"
                  checked={view.hierarchy !== false}
                  onChange={(v) => patch({hierarchy: v})}
                />
              </div>
            </>
          )}
          {live && (
            <div className="hint">
              Sort, grouping, widths and other display preferences are saved on this device.
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="popupHead">
            {popup.mode === 'main' && (
              <button className="iconPlain" onClick={() => open()} aria-label="Back to view options">
                <ChevronLeftIcon />
              </button>
            )}
            <strong className="grow">{labels[section]}</strong>
            <button aria-label="Close options" className="iconPlain" onClick={close}>
              <XIcon />
            </button>
          </div>
          <div className="pickerSearch">
            <SearchIcon />
            <input
              value={query}
              className="bare"
              aria-label="Find field"
              placeholder="Find a field"
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {section === 'fields' && p.canUpdate && (
            <button
              className="choice addField"
              onClick={() => {
                close()
                fieldDialog()
              }}
            >
              <PlusIcon />
              Add field
            </button>
          )}
          {section === 'sort' && (
            <div className="hint">Click again for descending order, then once more to remove the sort.</div>
          )}
          <div className="options" role="menu">
            {!query &&
              section !== 'fields' &&
              section !== 'column' &&
              entry('', section === 'sum' ? 'Count' : section === 'sort' ? 'Manual' : 'None')}
            {available.map((f) => entry(f.name, f.name))}
            {!available.length && query && <div className="hint">No matching fields</div>}
          </div>
        </>
      )}
    </Floating>
  )
}

export function FilterBar({open}: {open: (element: HTMLElement) => void}) {
  const {p, filter, changeFilter, items, search, archive, dirty, discard, handle, saveView, writing} =
    useDesk()
  const [focused, setFocused] = useState(false)
  const [index, setIndex] = useState(0)
  const parts = filter.match(/^(.*?)(-?[\w-]*:(?:"[^"]*"?|[^ ]*)|-?[\w-]*)$/)
  const last = parts?.[2] ?? '',
    prefix = parts?.[1] ?? filter
  const neg = last.startsWith('-') ? '-' : ''
  const [name, value] = last.slice(neg.length).toLowerCase().split(':')
  const keys = [
    ...new Set([
      'is',
      'assignee',
      'status',
      'label',
      'repo',
      'priority',
      'type',
      'has',
      'no',
      ...p.fields.map((f) => fieldQualifier(f.name)),
    ]),
  ]
  const field = p.fields.find((f) => fieldQualifier(f.name) === name)
  function choices() {
    if (value === undefined) return keys.filter((k) => k.startsWith(name)).map((k) => k + ':')
    if (name === 'is') return ['issue', 'pr', 'open', 'closed', 'draft', 'merged'].map((v) => 'is:' + v)
    if (name === 'has' || name === 'no')
      return keys.filter((k) => !['is', 'has', 'no'].includes(k)).map((k) => name + ':' + k)
    if (!field) return []
    const known = field.options?.map((o) => o.name) ?? [
      ...new Set(p.items.flatMap((i) => displayValues(i, field.name, p.fields))),
    ]
    if (name === 'assignee') known.unshift('@me')
    return known.map((v) => qualifier(field.name, v))
  }
  const suggests =
    focused && (filter === '' || !!last || filter.endsWith(' '))
      ? choices()
          .filter(
            (v) =>
              value === undefined ||
              v
                .toLowerCase()
                .slice(name.length + 1)
                .replace(/^"/, '')
                .includes(value.replace(/^"/, '')),
          )
          .slice(0, 10)
      : []
  const valid = index < suggests.length ? index : 0
  function choose(term: string) {
    changeFilter(prefix + neg + term + (term.endsWith(':') ? '' : ' '))
    setIndex(0)
    search.current?.focus()
  }
  const showFilter = filter && !focused
  return (
    <div className="bar">
      <div className="searchWrap">
        <SearchIcon />
        {showFilter && (
          <div className="queryPreview" aria-hidden>
            {filter.split(/(:"[^"]+"|:[^\s]+)/g).map((v, i) =>
              i % 2 ? (
                <span key={i}>
                  :<mark>{v.slice(1)}</mark>
                </span>
              ) : (
                v
              ),
            )}
          </div>
        )}
        <input
          className={'bare grow' + (showFilter ? ' faded' : '')}
          ref={search}
          value={filter}
          autoComplete="off"
          spellCheck={false}
          role="combobox"
          aria-expanded={!!suggests.length}
          aria-label="Filter"
          aria-controls="filter-options"
          aria-autocomplete="list"
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder="Filter by keyword or by field"
          onChange={(e) => {
            setIndex(0)
            changeFilter(e.target.value)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Escape') {
              e.stopPropagation()
              e.currentTarget.blur()
            }
            if (e.key === 'Enter') {
              e.preventDefault()
              if (
                suggests[valid] &&
                (index > 0 ||
                  last.endsWith(':') ||
                  (value !== undefined && suggests[valid].toLowerCase() !== last.toLowerCase()))
              )
                choose(suggests[valid])
              else e.currentTarget.blur()
            }
            if (suggests.length && e.key === 'Tab' && last) {
              e.preventDefault()
              choose(suggests[valid])
            }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              setIndex(
                (valid + (e.key === 'ArrowDown' ? 1 : -1) + suggests.length) % Math.max(1, suggests.length),
              )
            }
          }}
        />
        {filter && (
          <>
            <CounterLabel>{items.length}</CounterLabel>
            <button
              aria-label="Clear filter"
              className="iconPlain"
              onClick={() => {
                changeFilter('')
                search.current?.focus()
              }}
            >
              <XCircleFillIcon />
            </button>
          </>
        )}
        {!!suggests.length && (
          <div id="filter-options" role="listbox" className="suggestions">
            {suggests.map((v, i) => (
              <button
                key={v}
                aria-selected={valid === i}
                className="choice"
                role="option"
                onMouseDown={(e) => {
                  e.preventDefault()
                  choose(v)
                }}
              >
                {v}
              </button>
            ))}
          </div>
        )}
      </div>
      {!archive && dirty && (
        <>
          <IconButton
            variant="invisible"
            aria-label="Discard view changes"
            icon={XIcon}
            onClick={() => discard()}
          />
          {p.canUpdate && (
            <Button disabled={writing} onClick={() => handle(() => saveView())} variant="primary">
              Save view
            </Button>
          )}
        </>
      )}
      {!archive && (
        <Button leadingVisual={GearIcon} aria-label="View" onClick={(e) => open(e.currentTarget)}>
          View
        </Button>
      )}
    </div>
  )
}

export function SlicePane() {
  const {p, view, results, slice, setSlice, patch} = useDesk()
  if (!view.slice) return null
  const groups = groupItems(results, view.slice, p.fields)
  return (
    <aside className="slicePane">
      <div className="popupHead">
        <strong>{view.slice}</strong>
        <IconButton
          aria-label="Remove slice"
          icon={XIcon}
          size="small"
          variant="invisible"
          onClick={() => patch({slice: undefined})}
        />
      </div>
      <button className="choice" aria-selected={slice === undefined} onClick={() => setSlice(undefined)}>
        All <span className="grow" />
        <CounterLabel>{results.length}</CounterLabel>
      </button>
      {groups.map((g) => (
        <button
          key={g.name}
          className="choice"
          aria-selected={slice === g.name}
          onClick={() => setSlice(g.name)}
        >
          <span className="truncate grow">{g.name || 'No ' + view.slice!.toLowerCase()}</span>
          <CounterLabel>{g.items.length}</CounterLabel>
        </button>
      ))}
    </aside>
  )
}
