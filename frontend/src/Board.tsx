import {useState, type DragEvent} from 'react'
import {Button, CounterLabel, IconButton} from '@primer/react'
import {ArchiveIcon, EyeClosedIcon, EyeIcon, FilterIcon, GearIcon, PlusIcon, XIcon} from '@primer/octicons-react'
import {changeMembership} from './actions'
import {groupValue, moveCard, placement} from './grouping'
import {displayValues, groupItems} from './filters'
import {columnField, editable, pickFields, qualifier} from './project'
import {useDesk} from './desk'
import type {Field, Item} from './model'
import {anchorAt, Empty, Face, ItemIcon, Menu, Pill, tint} from './ui'
import {RowActions} from './Table'
import {CellValue} from './Cells'

function toggleFilter(filter: string, name: string, value: string) {
  const term = ' ' + qualifier(name, value) + ' '
  const current = ' ' + filter.trim() + ' '
  return (current.includes(term) ? current.replace(term, ' ') : current + term.trim()).trim()
}

function Card({item: i, column, dragging}: {item: Item; column: Field; dragging: boolean}) {
  const {p, view, openItem, filter, changeFilter, selected, setSelected, edit} = useDesk()
  const pick = () => setSelected((s) => (s.includes(i.id) ? s.filter((id) => id !== i.id) : [...s, i.id]))
  const apply = (name: string, value: string) => changeFilter(toggleFilter(filter, name, value))
  const fields = pickFields(p, view)
  const showAssignees = view.fields.includes('Assignees')
  const repo = i.repo?.nameWithOwner
  const repoName = view.fields.includes('Repository') ? repo : repo?.split('/').pop()
  const chips = fields
    .filter((f) => !['Assignees', 'Title', 'Repository', column.name].includes(f.name))
    .map((f) => ({f, vals: displayValues(i, f.name, p.fields)}))
    .filter((c) => c.vals.length)
  return (
    <article
      className={`card ${dragging ? 'dragging' : ''} ${selected.includes(i.id) ? 'chosen' : ''}`}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget) {
          if (e.key === 'Enter') openItem(i)
          if (e.key === ' ') {
            e.preventDefault()
            pick()
          }
        }
      }}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('button,a,input,[role=menu]')) return
        if (e.metaKey || e.shiftKey) pick()
        else openItem(i)
      }}
    >
      <div className="cardMeta">
        <ItemIcon item={i} />
        <span className="truncate" title={repo}>
          {repoName ?? (i.kind === 'DraftIssue' ? 'Draft' : 'Restricted')}
          {i.number ? ' #' + i.number : ''}
        </span>
        <span className="grow" />
        <RowActions item={i} select={pick} />
        {showAssignees &&
          i.assignees.slice(0, 4).map((a) => (
            <button
              key={a.id}
              className="plain"
              aria-label={'Filter by ' + a.login}
              onClick={() => apply('Assignees', a.login)}
            >
              <Face who={a} />
            </button>
          ))}
        {showAssignees && i.assignees.length > 4 && (
          <span
            title={i.assignees
              .slice(4)
              .map((a) => a.login)
              .join(', ')}
          >
            +{i.assignees.length - 4}
          </span>
        )}
      </div>
      <button className="plain cardTitle" onClick={(e) => (e.metaKey || e.shiftKey ? pick() : openItem(i))}>
        {i.title}
      </button>
      {!!chips.length && (
        <div className="cardFields">
          {chips.map(({f, vals}) => {
            if (f.name === 'Linked pull requests' || f.name === 'Sub-issues progress')
              return <CellValue key={f.id} item={i} project={p} field={f} />
            return vals.map((value) => {
              const opt = (f.name === 'Labels' ? i.labels : f.name === 'Type' ? [i.issueType] : f.options)?.find(
                (x) => x?.name === value,
              )
              return (
                <button
                  className="plain chipButton"
                  key={f.id + value}
                  title={f.name + ' · ' + value}
                  aria-label={f.name + ': ' + value}
                  onClick={() => apply(f.name, value)}
                  onContextMenu={(e) => {
                    if (p.canUpdate && editable(f, i)) {
                      e.preventDefault()
                      edit(anchorAt(e.currentTarget), f, i.id)
                    }
                  }}
                >
                  {opt ? <Pill option={opt} /> : <span className="truncate">{value}</span>}
                </button>
              )
            })
          })}
        </div>
      )}
    </article>
  )
}
const dragType = 'application/x-projectdesk-card'
export function Board() {
  const {p, items, view, patch, fieldDialog, handle, commit, add, filter, changeFilter, writing, prompt} =
    useDesk()
  const [drag, setDrag] = useState<{id: string; column: string; lane: string}>(),
    [hover, setHover] = useState('')
  const column = columnField(p, view)
  if (!column)
    return (
      <Empty title="Choose a single-select field to organize cards">
        {p.canUpdate && <Button onClick={() => fieldDialog()}>Add field</Button>}
      </Empty>
    )
  const lane = p.fields.find((f) => f.name === view.group && f.id !== column.id)
  const moving = drag && items.find((item) => item.id === drag.id)
  function groups(field: Field) {
    const result = groupItems(items, field.name, p.fields, true)
    if (!result.length || (moving && editable(field, moving) && !result.some((g) => !g.name)))
      result.push({name: '', items: []})
    return result
  }
  const lanes = lane ? groups(lane) : []
  const columns = groups(column)
  const canManage = p.canUpdate && !column.isIssueField
  const canWrite = p.canUpdate && !writing
  const hidden = view.hidden || []
  const sum = p.fields.find((f) => f.name === view.sum)
  const nameOf = (name: string) => name || 'No ' + column.name.toLowerCase()
  const stop = () => {
    setHover('')
    setDrag(undefined)
  }
  const slot = (e: DragEvent, idx: number) =>
    idx + (e.clientY > e.currentTarget.getBoundingClientRect().top + e.currentTarget.clientHeight / 2 ? 1 : 0)
  function onDragOver(e: DragEvent, pos: string) {
    if (!drag || !canWrite || !e.dataTransfer.types.includes(dragType)) return
    e.preventDefault()
    e.stopPropagation()
    setHover(pos)
    e.dataTransfer.dropEffect = 'move'
    const area = e.currentTarget.closest('.boardArea')
    if (area) {
      const bounds = area.getBoundingClientRect()
      if (e.clientX < bounds.left + 45) area.scrollLeft -= 16
      if (e.clientX > bounds.right - 45) area.scrollLeft += 16
    }
    const panel = lane ? area : e.currentTarget.closest('.cardList')
    if (panel) {
      const bounds = panel.getBoundingClientRect()
      if (e.clientY < bounds.top + 45) panel.scrollTop -= 14
      if (e.clientY > bounds.bottom - 45) panel.scrollTop += 14
    }
  }
  const layout = lane
    ? {gridTemplateRows: `max-content max-content repeat(${lanes.length},max-content) minmax(40px,1fr)`}
    : undefined
  return (
    <div className={'boardArea' + (lane ? ' hasLanes' : '')} style={layout}>
      {columns.map(({name, items: members}, colIndex) => {
        const choice = column.options?.find((o) => o.name === name)
        const value = groupValue(column, name)
        const limit = view.limits?.[name]
        const count = sum ? members.reduce((n, i) => n + Number(i.values[sum.id] ?? 0), 0) : members.length
        const grouped = new Map(groupItems(members, lane?.name || '', p.fields).map((g) => [g.name, g.items]))
        const laneRows = lane
          ? lanes.map((g) => ({name: g.name, items: grouped.get(g.name) ?? []}))
          : [{name: '', items: members}]
        if (hidden.includes(name))
          return (
            <button
              className="hiddenColumn"
              key={name}
              onClick={() => patch({hidden: hidden.filter((n) => n !== name)})}
            >
              <EyeIcon />
              {nameOf(name)} · {members.length}
            </button>
          )
        const drop = (e: DragEvent, rows: Item[], pos: number, laneName = '') => {
          e.preventDefault()
          e.stopPropagation()
          stop()
          if (!canWrite || !drag || drag.id !== e.dataTransfer.getData(dragType)) return
          const after = view.sort.length ? undefined : placement(p.items, rows, pos, drag.id)
          const moves = [{field: column, from: drag.column, to: name}]
          if (lane) moves.push({field: lane, from: drag.lane, to: laneName})
          if (after === undefined && moves.every((m) => m.from === m.to)) return
          void handle(() => commit(moveCard(drag.id, moves, after)))
        }
        const openAdd = () => value && add({initial: [value]})
        return (
          <section key={name} className="boardColumn" aria-label={nameOf(name)}>
            <div className="columnHead">
              <span className="statusDot" style={{color: tint(choice?.color)}} />
              <strong className="truncate">{nameOf(name)}</strong>
              <CounterLabel
                className={limit && members.length > limit ? 'overLimit' : ''}
                title={sum ? 'Sum of ' + sum.name : 'Items'}
              >
                {limit && !sum ? `${count} / ${limit}` : count}
              </CounterLabel>
              <span className="grow" />
              <Menu
                label={'Actions for column ' + nameOf(name)}
                items={[
                  {
                    label: 'Filter by this column',
                    icon: <FilterIcon />,
                    run: () => changeFilter(toggleFilter(filter, column.name, name)),
                  },
                  {label: 'Hide column', icon: <EyeClosedIcon />, run: () => patch({hidden: [...hidden, name]})},
                  {
                    label: limit ? 'Change limit' : 'Set column limit',
                    run: () =>
                      prompt({
                        title: 'Column limit',
                        hint: 'Number of items',
                        label: 'Set limit',
                        input: String(limit || 10),
                        accept: (text) => {
                          if (!Number.isInteger(+text) || +text < 1) throw Error('Enter a positive whole number.')
                          patch({limits: {...view.limits, [name]: +text}})
                        },
                      }),
                  },
                  !!limit && {
                    label: 'Clear limit',
                    icon: <XIcon />,
                    run: () => patch({limits: {...view.limits, [name]: 0}}),
                  },
                  canManage && {label: 'Edit field', icon: <GearIcon />, run: () => fieldDialog(column)},
                  canWrite &&
                    !!members.length && {
                      label: 'Archive all items',
                      icon: <ArchiveIcon />,
                      run: () =>
                        prompt({
                          title: 'Archive items?',
                          text: `Archive ${members.length} items in ${nameOf(name)}? You can restore them from Archived items.`,
                          label: 'Archive',
                          accept: () =>
                            handle(() =>
                              commit(
                                changeMembership(
                                  members.map((i) => i.id),
                                  'archive',
                                ),
                              ),
                            ),
                        }),
                    },
                ]}
              />
              {p.canUpdate && value && (
                <IconButton
                  disabled={writing}
                  aria-label={'Add item to ' + nameOf(name)}
                  icon={PlusIcon}
                  size="small"
                  variant="invisible"
                  onClick={openAdd}
                />
              )}
            </div>
            {(lane || choice?.description) && <div className="columnDescription">{choice?.description}</div>}
            <div
              className="cardList"
              onDragOver={(e) => onDragOver(e, name + 'end')}
              onDrop={(e) => drop(e, members, members.length)}
            >
              {laneRows.map((g, laneIndex) => {
                const key = colIndex + '/' + laneIndex + '/'
                const initial = lane && groupValue(lane, g.name)
                const label = g.name || 'No ' + lane?.name
                return (
                  <div
                    key={g.name}
                    className="cardGroup"
                    onDragOver={(e) => onDragOver(e, key + 'end')}
                    onDrop={(e) => drop(e, g.items, g.items.length, g.name)}
                  >
                    {lane && (
                      <div className="swimHead">
                        <span className="truncate" title={label}>
                          {label}
                        </span>
                        <CounterLabel>{g.items.length}</CounterLabel>
                        <span className="grow" />
                        {p.canUpdate && value && initial && (
                          <IconButton
                            size="small"
                            disabled={writing}
                            variant="invisible"
                            aria-label={`Add item to ${nameOf(name)} · ${label}`}
                            icon={PlusIcon}
                            onClick={() => add({initial: [value, initial]})}
                          />
                        )}
                      </div>
                    )}
                    {g.items.map((item, idx) => (
                      <div
                        key={item.id}
                        draggable={canWrite && item.kind !== 'Redacted'}
                        className={
                          'draggableCard ' +
                          (hover === key + idx
                            ? 'insertBefore'
                            : hover === key + (idx + 1) && idx === g.items.length - 1
                              ? 'insertAfter'
                              : '')
                        }
                        onDragStart={(e) => {
                          e.dataTransfer.setData(dragType, item.id)
                          e.dataTransfer.effectAllowed = 'move'
                          setDrag({id: item.id, column: name, lane: g.name})
                        }}
                        onDragEnd={stop}
                        onDragOver={(e) => onDragOver(e, key + slot(e, idx))}
                        onDrop={(e) => drop(e, g.items, slot(e, idx), g.name)}
                      >
                        <Card
                          item={item}
                          column={column}
                          dragging={drag?.id === item.id && drag.lane === g.name}
                        />
                      </div>
                    ))}
                    {hover === key + 'end' && <div className="dropMarker" />}
                  </div>
                )
              })}
              {hover === name + 'end' && <div className="dropMarker" />}
            </div>
            {p.canUpdate && value && (
              <button disabled={writing} className="plain columnAdd" onClick={openAdd}>
                <PlusIcon /> Add item
              </button>
            )}
          </section>
        )
      })}
      {canManage && (
        <IconButton
          size="small"
          disabled={writing}
          icon={PlusIcon}
          aria-label="Add a new column to the board"
          onClick={() => fieldDialog(column)}
        />
      )}
    </div>
  )
}
