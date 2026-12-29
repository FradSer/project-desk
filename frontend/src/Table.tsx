import {
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import {Button, CounterLabel, IconButton} from '@primer/react'
import {
  ArchiveIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckboxIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  EyeClosedIcon,
  GearIcon,
  GrabberIcon,
  IssueDraftIcon,
  IssueOpenedIcon,
  KebabHorizontalIcon,
  LinkExternalIcon,
  MoveToBottomIcon,
  MoveToTopIcon,
  PlusIcon,
  RepoIcon,
  SortAscIcon,
  SortDescIcon,
  TrashIcon,
  UndoIcon,
  XIcon,
} from '@primer/octicons-react'
import type {Field, Item} from './model'
import {addToProject, updateItems} from './actions'
import {editable, groupedHierarchy, pickFields, qualifier, writableTypes} from './project'
import {displayValues, exportTSV, groupItems} from './filters'
import {useDesk} from './desk'
import {anchorAt, Empty, ItemIcon, Menu, type Action} from './ui'
import {FieldCell} from './Cells'
import {PartialWriteError} from './githubWrite'
import {groupValue} from './grouping'

export function RowActions({item: i, anchor, select}: {item: Item; anchor?: ReactNode; select?: () => void}) {
  const {p, live, view, setModal, openItem, renameItem, membership, commit, handle, add, copy, archive} = useDesk()
  const move = (after: string | null) => handle(() => commit(updateItems([i.id], [], after)))
  const canMove = p.canUpdate && !archive && !view.sort.length
  return (
    <Menu
      label="Row actions"
      align="start"
      anchor={
        <button className="plain iconPlain rowActions" aria-label={`Actions for ${i.title}`}>
          {anchor ?? <KebabHorizontalIcon />}
        </button>
      }
      items={[
        {label: 'Open item', icon: <IssueOpenedIcon />, run: () => openItem(i), disabled: i.kind === 'Redacted'},
        p.canUpdate &&
          i.kind !== 'Redacted' &&
          i.permissions?.update !== false && {label: 'Edit title', run: () => renameItem(i), keyHint: 'F2'},
        !!i.url && {
          label: 'View on GitHub',
          icon: <LinkExternalIcon />,
          run: () => window.open(i.url, '_blank', 'noopener,noreferrer'),
        },
        {label: i.url ? 'Copy link' : 'Copy title', icon: <CopyIcon />, run: () => copy(i.url || i.title)},
        !!select && {label: 'Select item', icon: <CheckboxIcon />, run: select},
        p.canUpdate &&
          i.kind === 'DraftIssue' && {
            label: 'Convert to issue',
            icon: <RepoIcon />,
            run: () => setModal({type: 'convert', item: i}),
          },
        p.canUpdate &&
          i.kind === 'Issue' &&
          i.permissions?.metadata !== false &&
          !archive && {label: 'Add sub-issue', icon: <PlusIcon />, run: () => add({parent: i, mode: 'child'})},
        canMove && 'divider',
        canMove && {label: 'Move to top', icon: <MoveToTopIcon />, run: () => move(null)},
        canMove && {
          label: 'Move to bottom',
          icon: <MoveToBottomIcon />,
          run: () => move(p.items.filter((it) => !it.archived && it.id !== i.id).at(-1)?.id ?? null),
        },
        p.canUpdate && 'divider',
        p.canUpdate && {
          label: archive ? 'Restore' : 'Archive',
          icon: archive ? <UndoIcon /> : <ArchiveIcon />,
          run: () => membership([i.id], archive ? 'restore' : 'archive'),
        },
        p.canUpdate && {
          label: live ? 'Delete from project' : 'Remove from project',
          icon: <TrashIcon />,
          danger: true,
          run: () => membership([i.id], 'remove'),
        },
      ]}
    />
  )
}

export function QuickAdd() {
  const {view, commit, handle, add, quickAdd, writing, p, setNotice} = useDesk()
  const [title, setTitle] = useState('')
  async function enter() {
    const text = title.trim()
    if (!text || writing) return
    if (/^(?:https:\/\/github.com\/|[\w.-]+\/[\w.-]+#|#)/i.test(text)) {
      add({mode: 'existing', title: text === '#' ? '' : text})
      setTitle('')
      return
    }
    const ok = await handle(async () => {
      try {
        return await commit(addToProject({title: text}, view), {forceRefresh: true})
      } catch (e) {
        if (e instanceof PartialWriteError) setTitle('')
        throw e
      }
    })
    if (ok) {
      setTitle('')
      setNotice(view.filter ? 'Draft added. The current filter may hide it.' : 'Draft added')
      requestAnimationFrame(() => quickAdd.current?.focus())
    }
  }
  if (!p.canUpdate) return null
  return (
    <div className="quickAdd">
      <Menu
        label="Add item"
        align="start"
        anchor={
          <button aria-label="Create new item or add existing item" className="plain iconPlain">
            <PlusIcon />
          </button>
        }
        items={[
          {label: 'Create new issue', icon: <IssueOpenedIcon />, run: () => add({mode: 'issue', title})},
          {label: 'Create draft', icon: <IssueDraftIcon />, run: () => add({mode: 'draft', title})},
          {
            label: 'Add existing issue or pull request',
            icon: <PlusIcon />,
            run: () => add({mode: 'existing', title}),
          },
        ]}
      />
      <input
        className="bare"
        ref={quickAdd}
        placeholder="Start typing to create a draft, or type # to add an existing item"
        aria-label="Add item"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        readOnly={writing}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') {
            e.preventDefault()
            void enter()
          }
          if (e.key === 'Escape') {
            setTitle('')
            e.currentTarget.blur()
          }
          if (e.key === '#' && !title) {
            e.preventDefault()
            add({mode: 'existing'})
          }
        }}
      />
      {title && (
        <Button size="small" onClick={enter} disabled={writing}>
          Add
        </Button>
      )}
    </div>
  )
}

export function Selection() {
  const {p, items, selected, setSelected, edit, membership, archive, view, copy} = useDesk()
  if (!selected.length) return null
  const rows = items.filter((i) => selected.includes(i.id))
  const fields = p.fields.filter((f) => writableTypes.includes(f.type) && rows.every((i) => editable(f, i)))
  return (
    <div className="selection">
      <strong>{selected.length} selected</strong>
      <button className="textLink" onClick={() => setSelected(items.map((i) => i.id))}>
        Select all {items.length}
      </button>
      <span className="grow" />
      <IconButton
        size="small"
        icon={CopyIcon}
        aria-label="Copy selected rows"
        onClick={() => copy(exportTSV(rows, view.fields, p.fields))}
      />
      {p.canUpdate && (
        <>
          {fields.map((f) => (
            <Button key={f.id} size="small" onClick={(e) => edit(anchorAt(e.currentTarget), f, ...selected)}>
              {f.name}
            </Button>
          ))}
          <Button
            size="small"
            leadingVisual={archive ? UndoIcon : ArchiveIcon}
            onClick={() => membership(selected, archive ? 'restore' : 'archive')}
          >
            {archive ? 'Restore' : 'Archive'}
          </Button>
          <Button size="small" variant="danger" onClick={() => membership(selected, 'remove')}>
            Remove
          </Button>
        </>
      )}
      <IconButton
        size="small"
        variant="invisible"
        aria-label="Clear selection"
        icon={XIcon}
        onClick={() => setSelected([])}
      />
    </div>
  )
}

function Header({
  field: f,
  offset,
  width,
  move,
}: {
  field: Field
  offset: number
  width: number
  move: (from: number, to: number) => void
}) {
  const {p, view, patch, fieldDialog, archive} = useDesk()
  const sort = view.sort.find((s) => s.field === f.name)
  const setSort = (direction: 'ASC' | 'DESC') =>
    patch({sort: [{field: f.name, direction}, ...view.sort.filter((s) => s.field !== f.name)]})
  const canGroup = !['Title', 'Labels', 'Reviewers', 'Linked pull requests', 'Sub-issues progress'].includes(
    f.name,
  )
  const items: (Action | 'divider' | false)[] = [
    {label: 'Sort ascending', icon: <SortAscIcon />, run: () => setSort('ASC')},
    {label: 'Sort descending', icon: <SortDescIcon />, run: () => setSort('DESC')},
    !!sort && {
      label: 'Remove sort',
      icon: <XIcon />,
      run: () => patch({sort: view.sort.filter((s) => s.field !== f.name)}),
    },
    canGroup && {
      label: view.group === f.name ? 'Ungroup' : 'Group by this field',
      run: () => patch({group: view.group === f.name ? undefined : f.name}),
    },
    offset > 0 && 'divider',
    offset > 0 && {
      label: 'Move left',
      icon: <ArrowLeftIcon />,
      disabled: offset === 1,
      run: () => move(offset, offset - 1),
    },
    offset > 0 && {
      label: 'Move right',
      icon: <ArrowRightIcon />,
      disabled: offset === view.fields.length - 1,
      run: () => move(offset, offset + 1),
    },
    offset > 0 && {
      label: 'Hide field',
      icon: <EyeClosedIcon />,
      run: () => patch({fields: view.fields.filter((v) => v !== f.name)}),
    },
    p.canUpdate &&
      writableTypes.includes(f.type) && {label: 'Edit field', icon: <GearIcon />, run: () => fieldDialog(f)},
  ]
  function resize(e: PointerEvent<HTMLSpanElement>) {
    e.preventDefault()
    e.stopPropagation()
    const x = e.clientX,
      el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    el.onpointermove = (event) =>
      patch({
        widths: {
          ...view.widths,
          [f.name]: Math.max(offset ? 100 : 280, Math.min(1300, width + event.clientX - x)),
        },
      })
    el.onlostpointercapture = () => {
      el.onpointermove = null
    }
  }
  return (
    <div className={'th' + (!offset ? ' pinned' : '')} role="columnheader">
      <span className="truncate grow">{f.name}</span>
      {!archive && sort && (
        <button
          className="iconPlain"
          aria-label="Reverse sort"
          onClick={() => setSort(sort.direction === 'ASC' ? 'DESC' : 'ASC')}
        >
          {sort.direction === 'ASC' ? <SortAscIcon /> : <SortDescIcon />}
        </button>
      )}
      {!archive && <Menu label={f.name + ' column options'} items={items} />}
      <span
        className="resize"
        role="separator"
        aria-label={'Resize ' + f.name}
        aria-orientation="vertical"
        onPointerDown={resize}
        onDoubleClick={() => {
          const w = {...view.widths}
          delete w[f.name]
          patch({widths: w})
        }}
      />
    </div>
  )
}
const dragType = 'application/x-projectdesk-row'
export function Table({showFields}: {showFields: (el: HTMLElement) => void}) {
  const {
    p,
    view,
    items,
    openItem,
    renameItem,
    patch,
    handle,
    commit,
    selected,
    setSelected,
    archive,
    changeFilter,
    filter,
    add,
    writing,
    copy,
  } = useDesk()
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [closed, setClosed] = useState<string[]>([])
  const [over, setOver] = useState<string>()
  const [viewport, setViewport] = useState(() => window.innerWidth)
  const last = useRef<string | undefined>(undefined)
  const container = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    const el = container.current
    if (!el) return
    setViewport(el.clientWidth)
    const observer = new ResizeObserver(() => setViewport(el.clientWidth))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const cols = pickFields(p, view)
  const widths = cols.map((f, i) => {
    // Leave enough of the scrollable area visible even after resizing the window.
    if (!i)
      return Math.min(
        Math.max(260, viewport - 215),
        view.widths?.Title ?? Math.max(365, Math.min(710, Math.round(viewport * 0.4))),
      )
    return (
      view.widths?.[f.name] ??
      (f.name === 'Repository' ? 200 : Math.max(140, Math.min(200, Math.round(viewport * 0.115))))
    )
  })
  const group = archive ? '' : view.group || ''
  const groupField = p.fields.find((f) => f.name === group)
  const groups = groupItems(items, group, p.fields)
  const canDrag = !archive && p.canUpdate && !writing && !view.sort.length && !group
  const width = widths.reduce((s, v) => s + v, 42)
  const grid = widths.map((w) => w + 'px').join(' ') + ' 1fr'
  const head = cols[0]
  const rows = groups.map((g) => ({
    ...g,
    initial: groupField && groupValue(groupField, g.name),
    rows:
      view.hierarchy !== false && !archive
        ? groupedHierarchy(g.items, expanded)
        : g.items.map((item) => ({item, depth: 0, expandable: false})),
  }))
  const order = rows.flatMap((g) => (group && closed.includes(g.name) ? [] : g.rows.map((r) => r.item.id)))
  let position = 0
  const selectedSet = new Set(selected)
  function select(id: string, shift = false) {
    const start = order.indexOf(last.current || ''),
      end = order.indexOf(id)
    setSelected((old) =>
      shift && start !== -1
        ? [...new Set([...old, ...order.slice(Math.min(start, end), Math.max(start, end) + 1)])]
        : old.includes(id)
          ? old.filter((v) => v !== id)
          : [...old, id],
    )
    last.current = id
  }
  function moveColumn(from: number, to: number) {
    const fields = [...view.fields]
    fields.splice(to, 0, ...fields.splice(from, 1))
    patch({fields})
  }
  function key(e: KeyboardEvent<HTMLDivElement>) {
    if (e.defaultPrevented || (e.target as HTMLElement).matches('input,textarea,select,[role=menuitem]')) return
    const cell = (e.target as HTMLElement).closest<HTMLElement>('[data-col]')
    if (!cell) return
    const col = Number(cell.dataset.col),
      row = Number(cell.dataset.row)
    if (e.key === 'F2' && p.canUpdate && !writing) {
      e.preventDefault()
      const item = items.find((i) => i.id === order[row])
      if (!col && item) renameItem(item)
      else cell.querySelector<HTMLButtonElement>('.fieldControl')?.click()
      return
    }
    if (e.key === ' ' && e.shiftKey) {
      e.preventDefault()
      select(order[row])
      return
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault()
      setSelected([...new Set(order)])
      return
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c') {
      const i = items.find((it) => it.id === order[row])
      if (!i) return
      e.preventDefault()
      void copy(
        selectedSet.has(i.id)
          ? exportTSV(
              items.filter((row) => selectedSet.has(row.id)),
              view.fields,
              p.fields,
            )
          : displayValues(i, cols[col].name, p.fields).join(', '),
      )
      return
    }
    if (e.target === cell && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault()
      cell.querySelector<HTMLButtonElement>('.itemTitle, .fieldControl')?.click()
      return
    }
    if (e.key === 'Escape') {
      setSelected([])
      return
    }
    const [dx, dy] =
      ({ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0]} as Record<string, number[]>)[
        e.key
      ] || []
    if (dx === undefined) return
    e.preventDefault()
    const next = container.current?.querySelector<HTMLElement>(`[data-row="${row + dy}"][data-col="${col + dx}"]`)
    next?.focus()
    next?.scrollIntoView({block: 'nearest', inline: 'nearest'})
  }
  function drop(e: DragEvent, id: string) {
    e.preventDefault()
    setOver(undefined)
    const from = e.dataTransfer.getData(dragType)
    if (!canDrag || !from || from === id || !order.includes(from)) return
    const rows = order.filter((k) => k !== from),
      idx = rows.indexOf(id)
    const after =
      e.clientY - e.currentTarget.getBoundingClientRect().top < e.currentTarget.clientHeight / 2
        ? (rows[idx - 1] ?? null)
        : id
    void handle(() => commit(updateItems([from], [], after)))
  }
  if (!head) return <Empty title="No fields available" />
  return (
    <div
      role="grid"
      aria-label={archive ? 'Archived items' : 'Project items'}
      className="sheet"
      ref={container}
      style={{'--title-width': widths[0] + 'px'} as React.CSSProperties}
      onKeyDown={key}
    >
      <div className="sheetInner" style={{minWidth: width, '--columns': grid} as React.CSSProperties}>
        <div role="row" className="gridLine headerLine">
          {cols.map((f, j) => (
            <Header key={f.id} field={f} offset={j} width={widths[j]} move={moveColumn} />
          ))}
          <div className="th tail">
            {!archive && (
              <IconButton
                aria-label="Add field"
                variant="invisible"
                icon={PlusIcon}
                size="small"
                onClick={(e) => showFields(e.currentTarget)}
              />
            )}
          </div>
        </div>
        {rows.map(({name, rows, items: members, initial}) => (
          <div role="rowgroup" key={name}>
            {group && (
              <div className="groupHead">
                <button
                  className="plain inline"
                  onClick={() =>
                    setClosed((old) => (old.includes(name) ? old.filter((n) => n !== name) : [...old, name]))
                  }
                >
                  {closed.includes(name) ? <ChevronRightIcon /> : <ChevronDownIcon />}
                  <strong>{name || 'No ' + group}</strong>
                  <CounterLabel>{members.length}</CounterLabel>
                </button>
                <button
                  className="subtleAction"
                  onClick={() => changeFilter((filter + ' ' + qualifier(group, name)).trim())}
                >
                  Filter
                </button>
                {p.canUpdate && initial && (
                  <IconButton
                    aria-label={'Add item to ' + (name || 'No ' + group)}
                    size="small"
                    variant="invisible"
                    icon={PlusIcon}
                    disabled={writing}
                    onClick={() => add({initial: [initial]})}
                  />
                )}
              </div>
            )}
            {(!group || !closed.includes(name)) &&
              rows.map(({item: i, depth, expandable}) => {
                const index = position++,
                  checked = selectedSet.has(i.id)
                const common = {tabIndex: -1, 'data-row': index, role: 'gridcell'}
                return (
                  <div
                    role="row"
                    aria-selected={checked}
                    className={`gridLine dataRow ${checked ? 'checked' : ''} ${over === i.id ? 'dragOver' : ''}`}
                    key={i.id}
                    onDragOver={(e) => {
                      if (canDrag && e.dataTransfer.types.includes(dragType)) {
                        e.preventDefault()
                        setOver(i.id)
                      }
                    }}
                    onDrop={(e) => drop(e, i.id)}
                    onDragEnd={() => setOver(undefined)}
                  >
                    <div
                      {...common}
                      tabIndex={index === 0 ? 0 : -1}
                      data-col={0}
                      className="td pinned titleCell"
                      onClick={(e) => {
                        if (e.currentTarget === e.target) e.currentTarget.focus()
                      }}
                    >
                      <div
                        className="gutter"
                        draggable={canDrag}
                        onDragStart={(e) => {
                          e.dataTransfer.setData(dragType, i.id)
                          e.dataTransfer.effectAllowed = 'move'
                        }}
                      >
                        {canDrag && (
                          <span className="dragHandle" title="Drag to reorder">
                            <GrabberIcon size={14} />
                          </span>
                        )}
                        <button
                          className="rowNum"
                          aria-label={`Select row ${index + 1}`}
                          aria-pressed={checked}
                          onClick={(e) => select(i.id, e.shiftKey)}
                        >
                          {checked ? <CheckboxIcon size={16} /> : index + 1}
                        </button>
                        <RowActions item={i} select={() => select(i.id)} />
                      </div>
                      <span className="treeSpace" style={{marginLeft: depth * 18}}>
                        {expandable && (
                          <button
                            className="iconPlain"
                            aria-expanded={expanded.has(i.id)}
                            aria-label={`${expanded.has(i.id) ? 'Collapse' : 'Expand'} ${i.title}`}
                            onClick={() => {
                              const next = new Set(expanded)
                              if (!next.delete(i.id)) next.add(i.id)
                              setExpanded(next)
                            }}
                          >
                            {expanded.has(i.id) ? <ChevronDownIcon /> : <ChevronRightIcon />}
                          </button>
                        )}
                      </span>
                      <ItemIcon item={i} />
                      <button
                        disabled={i.kind === 'Redacted'}
                        className="plain itemTitle truncate"
                        title={i.title}
                        onClick={(e) => (e.shiftKey || e.metaKey ? select(i.id, e.shiftKey) : openItem(i))}
                      >
                        {i.title}
                      </button>
                      {i.number && <span className="number">#{i.number}</span>}
                      {p.canUpdate && i.kind === 'Issue' && i.permissions?.metadata !== false && !archive && (
                        <button
                          className="addChild iconPlain"
                          aria-label={'Add sub-issue to ' + i.title}
                          onClick={() => add({parent: i, mode: 'child'})}
                        >
                          <PlusIcon size={14} />
                        </button>
                      )}
                    </div>
                    {cols.slice(1).map((f, j) => (
                      <div {...common} key={f.id} data-col={j + 1} className="td">
                        <FieldCell field={f} item={i} />
                      </div>
                    ))}
                    <div className="td tail" />
                  </div>
                )
              })}
          </div>
        ))}
        {!items.length && (
          <div className="noRows">
            <Empty title={archive ? 'No archived items' : filter ? 'No matching items' : 'No items'}>
              {filter && <Button onClick={() => changeFilter('')}>Clear filter</Button>}
            </Empty>
          </div>
        )}
        {!archive && <QuickAdd />}
        <div className="sheetFill" />
      </div>
    </div>
  )
}
