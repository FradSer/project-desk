import {Fragment, useRef, useState, type CSSProperties, type PointerEvent} from 'react'
import {Button, ButtonGroup, CounterLabel, IconButton, SegmentedControl, Select} from '@primer/react'
import {
  ArrowRightIcon,
  CalendarIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PlusIcon,
} from '@primer/octicons-react'
import {displayValues, groupItems} from './filters'
import type {AddContext} from './actions'
import {groupValue} from './grouping'
import {PartialWriteError} from './githubWrite'
import type {Field, Item, Project, View} from './model'
import {editable, message} from './project'
import {ItemIcon, Submit, tint} from './ui'
import './roadmap.css'

type Props = {
  project: Project
  view: View
  items: Item[]
  readOnly: boolean
  onView: (patch: Partial<View>) => void
  onOpen: (item: Item) => void
  onDates: (item: Item, values: {field: Field; value: string | null}[]) => Promise<boolean>
  onAdd: (context?: AddContext) => void
  onAddField: () => void
  onError: (message: string) => void
  writing: boolean
}
type Dates = [Field, Field]
type Span = [number | undefined, number | undefined]
const scales = ['Month', 'Quarter', 'Year']
const day = 86_400_000
const iso = (n: number) => new Date(n * day).toISOString().slice(0, 10)
const short = new Intl.DateTimeFormat('en-US', {month: 'short', day: 'numeric', timeZone: 'UTC'})
const month = new Intl.DateTimeFormat('en-US', {month: 'short', timeZone: 'UTC'})
const longMonth = new Intl.DateTimeFormat('en-US', {month: 'long', year: 'numeric', timeZone: 'UTC'})

function today() {
  const d = new Date()
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / day
}

function monthStart(n: number, shift = 0) {
  const d = new Date(n * day)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + shift, 1) / day
}

// Keep date-only values on calendar boundaries, including during DST transitions.
function range(item: Item, [start, end]: Dates): Span {
  function endpoint(f: Field, last: boolean) {
    if (f.type === 'ITERATION') {
      const option = f.options?.find((o) => o.id === item.values[f.id])
      if (!option?.startDate || !Number.isFinite(Date.parse(option.startDate))) return
      return Date.parse(option.startDate) / day + (last ? Math.max(0, (option.duration ?? 1) - 1) : 0)
    }
    const raw = f.type === 'DATE' ? item.values[f.id] : displayValues(item, f.name, [f])[0]
    if (typeof raw === 'string' && Number.isFinite(Date.parse(raw))) return Math.floor(Date.parse(raw) / day)
  }
  return [endpoint(start, false), endpoint(end, true)]
}

function calendar(center: number, zoom: number) {
  const monday = center - ((new Date(center * day).getUTCDay() + 6) % 7)
  const start = zoom === 2 ? monthStart(center, -5) : monday - (zoom ? 42 : 14)
  const end = zoom === 2 ? monthStart(start, 12) : start + (zoom ? 91 : 35)
  const length = end - start
  const percent = (distance: number) => `${(distance / length) * 100}%`
  const between = (a: number, b: number) => ({left: percent(a - start), width: percent(b - a)})
  const ticks = [],
    periods = []
  for (let d = start; d < end;) {
    const next = zoom === 2 ? monthStart(d, 1) : d + (zoom ? 7 : 1)
    const date = new Date(d * day)
    ticks.push({
      d,
      next,
      style: between(d, next),
      weekend: zoom === 0 && [0, 6].includes(date.getUTCDay()),
      label: zoom === 2 ? month.format(date) : zoom === 1 ? short.format(date) : date.getUTCDate(),
    })
    d = next
  }
  for (let d = start; d < end;) {
    const year = new Date(d * day).getUTCFullYear()
    const next = Math.min(end, zoom === 2 ? Date.UTC(year + 1, 0, 1) / day : monthStart(d, 1))
    const label = zoom === 2 ? year : longMonth.format(d * day)
    periods.push({d, style: between(d, next), label: (next - d) / length < 0.1 ? '' : label})
    d = next
  }
  return {start, end, length, ticks, periods, between, percent}
}

// Each endpoint is a separate mutation. Extend the end first when moving
// beyond it so even a partially saved range stays in chronological order.
export function dateChanges(item: Item, fields: Dates, draft: Record<string, string>) {
  const changes = fields.flatMap((field, i) => {
    const value = draft[field.id]
    if (
      (i && field.id === fields[0].id) ||
      value == null ||
      !editable(field, item) ||
      (item.values[field.id] ?? '') === value
    )
      return []
    return [{field, value: value || null}]
  })
  if (changes.length === 2) {
    const [next] = range({...item, values: {...item.values, ...draft}}, fields)
    const [, previous] = range(item, fields)
    if (next != null && previous != null && next > previous) changes.reverse()
  }
  return changes
}

function DateEditor({
  item,
  fields,
  close,
  onDates,
  writing,
  onError,
}: Pick<Props, 'onDates' | 'writing' | 'onError'> & {item: Item; fields: Dates; close: () => void}) {
  const [original] = useState(item.values)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const values = {...item.values, ...draft}
  const [a, b] = range({...item, values}, fields)
  const invalid = a != null && b != null && b < a
  const unique = fields[0].id === fields[1].id ? [fields[0]] : fields
  const changes = dateChanges(item, fields, draft)
  const stale = changes.some(({field}) => item.values[field.id] !== original[field.id])
  return (
    <Submit
      title="Edit dates"
      label="Save"
      close={close}
      disabled={writing || stale || invalid || !changes.length}
      submit={async () => {
        try {
          return await onDates(item, changes)
        } catch (error) {
          if (!(error instanceof PartialWriteError)) throw error
          onError(message(error))
          return true
        }
      }}
    >
      <strong>{item.title}</strong>
      {unique.map((field, i) => {
        const set = (value: string) => setDraft((prev) => ({...prev, [field.id]: value}))
        const date = i ? b : a
        return (
          <label key={field.id} className="rm-date-input">
            {field.name}
            {!editable(field, item) ? (
              <span>{date == null ? 'No date' : iso(date)} · Read-only</span>
            ) : field.type === 'ITERATION' ? (
              <Select block value={values[field.id] ?? ''} onChange={(e) => set(e.target.value)}>
                <Select.Option value="">No iteration</Select.Option>
                {field.options?.map((o) => (
                  <Select.Option key={o.id} value={o.id}>
                    {o.name}
                  </Select.Option>
                ))}
              </Select>
            ) : (
              <input
                type="date"
                className="input"
                value={values[field.id] ?? ''}
                onChange={(e) => set(e.target.value)}
              />
            )}
          </label>
        )
      })}
      {invalid && (
        <span className="rm-invalid" role="alert">
          The end date must be on or after the start date.
        </span>
      )}
      {stale && (
        <span className="rm-invalid" role="alert">
          These dates changed while you were editing. Reopen the editor to review them.
        </span>
      )}
    </Submit>
  )
}

type Axis = ReturnType<typeof calendar>
type TrackProps = Pick<Props, 'readOnly' | 'onOpen' | 'onDates' | 'onError' | 'writing'> & {
  item: Item
  fields: Dates
  axis: Axis
  color: string
  jump: (day: number) => void
  edit: () => void
}
type Drag = {origin: number; dayWidth: number; mode: 'start' | 'end' | 'move'; span: Span}

function shiftDates(d: Drag, axis: Axis, x: number): Span {
  const diff = Math.round((x - d.origin) / d.dayWidth)
  const [start, end] = d.span
  if (d.mode === 'start') return [Math.min(start! + diff, end!, axis.end - 1), end]
  if (d.mode === 'end') return [start, Math.max(end! + diff, start!, axis.start)]
  const shift = Math.min(axis.end - 1 - (start ?? end!), Math.max(axis.start - (end ?? start!), diff))
  return [start == null ? undefined : start + shift, end == null ? undefined : end + shift]
}

function Track({item, fields, axis, color, readOnly, onOpen, onDates, jump, edit, onError, writing}: TrackProps) {
  const drag = useRef<Drag | null>(null)
  const moved = useRef(false)
  const [preview, setPreview] = useState<Span>()
  const [saving, setSaving] = useState(false)
  const actual = range(item, fields)
  const [a, b] = preview ?? actual
  const canEdit = !readOnly && fields.some((f) => editable(f, item))
  const open = () => (canEdit ? edit() : onOpen(item))
  if (a == null && b == null)
    return canEdit ? (
      <button className="rm-unscheduled" disabled={writing} onClick={edit}>
        <PlusIcon /> Set dates
      </button>
    ) : (
      <span className="rm-unscheduled">No dates</span>
    )
  const from = a ?? b!,
    to = b ?? a!
  if (to < from)
    return (
      <button className="rm-invalid rm-unscheduled" onClick={open}>
        Check date order
      </button>
    )
  if (to < axis.start || from >= axis.end) {
    const past = to < axis.start
    return (
      <button
        className={'rm-offscreen ' + (past ? 'rm-past' : 'rm-future')}
        onClick={() => jump(past ? to : from)}
      >
        {past && <ChevronLeftIcon />}
        {short.format((past ? to : from) * day)}
        {!past && <ChevronRightIcon />}
      </button>
    )
  }
  const movable = (f: Field) => !readOnly && !writing && !saving && f.type === 'DATE' && editable(f, item)
  const canDrag = fields.every((f, i) => actual[i] == null || movable(f))
  const resize = a != null && b != null && fields[0].id !== fields[1].id
  const dates = from === to ? iso(from) : `${iso(from)} – ${iso(to)}`
  const start = Math.max(from, axis.start),
    end = Math.min(to + 1, axis.end)
  const style = {...axis.between(start, end), '--rm-color': color} as CSSProperties

  function pointerDown(e: PointerEvent<HTMLButtonElement>) {
    moved.current = false
    const mode = (e.target as HTMLElement).dataset.handle as Drag['mode'] | undefined
    if ((!mode && !canDrag) || e.button !== 0 || !e.isPrimary) return
    const target = e.currentTarget
    target.focus({preventScroll: true})
    target.setPointerCapture(e.pointerId)
    drag.current = {
      origin: e.clientX,
      dayWidth: target.parentElement!.clientWidth / axis.length,
      mode: mode ?? 'move',
      span: actual,
    }
  }
  function pointerMove(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current
    if (!d || !e.isPrimary || (Math.abs(e.clientX - d.origin) < 3 && !moved.current)) return
    moved.current = true
    setPreview(shiftDates(d, axis, e.clientX))
  }
  function cancel() {
    if (drag.current) {
      moved.current = true
      drag.current = null
      setPreview(undefined)
    }
  }
  async function pointerUp(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current
    if (!d || !e.isPrimary) return
    drag.current = null
    if (!moved.current || writing || !canEdit) {
      setPreview(undefined)
      return
    }
    if (d.span.some((value, i) => value !== actual[i])) {
      setPreview(undefined)
      onError('These dates have changed. Review the updated range before dragging again.')
      return
    }
    const final = shiftDates(d, axis, e.clientX)
    const draft: Record<string, string> = {}
    final.forEach((next, i) => {
      if (next != null && next !== actual[i]) draft[fields[i].id] = iso(next)
    })
    const changes = dateChanges(item, fields, draft)
    setSaving(true)
    try {
      if (changes.length) await onDates(item, changes)
    } catch (error) {
      onError(message(error))
    } finally {
      setSaving(false)
      setPreview(undefined)
    }
  }
  return (
    <button
      className="rm-bar"
      style={style}
      title={dates}
      aria-label={`${canEdit ? 'Edit dates' : 'Open'} for ${item.title}, ${dates}`}
      data-drag={canDrag}
      data-preview={!!preview}
      disabled={saving || (writing && canEdit)}
      onPointerDown={pointerDown}
      onPointerMove={pointerMove}
      onPointerUp={pointerUp}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onKeyDown={(e) => {
        if (e.key === 'Escape') cancel()
      }}
      onClick={(e) => {
        if (e.detail === 0 || !moved.current) open()
      }}
    >
      {resize && movable(fields[0]) && from >= axis.start && <span className="rm-handle" data-handle="start" />}
      {preview && (
        <span className="rm-preview" style={{[from < axis.start + axis.length / 2 ? 'left' : 'right']: 0}}>
          {dates}
        </span>
      )}
      <span className="rm-dates">
        {short.format(from * day)}
        {to !== from && ' – ' + short.format(to * day)}
      </span>
      {resize && movable(fields[1]) && to < axis.end && <span className="rm-handle" data-handle="end" />}
    </button>
  )
}

export function Roadmap({
  project,
  view,
  items,
  readOnly,
  onOpen,
  onView,
  onAdd,
  onAddField,
  onDates,
  onError,
  writing,
}: Props) {
  const [center, setCenter] = useState(today)
  const [zoom, setZoom] = useState(0)
  const [editingId, setEditing] = useState<string>()
  const editing = project.items.find((i) => i.id === editingId)
  const [collapsed, setCollapsed] = useState(new Set<string>())
  const now = today(),
    axis = calendar(center, zoom)
  const planned = project.fields.filter((f) => f.type === 'DATE' || f.type === 'ITERATION')
  const timestamps = ['Created', 'Updated', 'Closed'].map(
    (name) => project.fields.find((f) => f.name === name) ?? {id: name, name, type: name.toUpperCase()},
  )
  const available = [...planned, ...timestamps.filter((t) => !planned.includes(t))]
  const byName = (name?: string) => available.find((f) => f.name === name)
  const start = byName(view.start) ?? planned.find((f) => /^start/i.test(f.name)) ?? planned[0] ?? timestamps[0]
  const end =
    byName(view.end) ??
    planned.find((f) => /^(end|target|due)/i.test(f.name)) ??
    planned.find((f) => f.id !== start.id) ??
    planned[0] ??
    timestamps[1]
  const fields: Dates = [start, end]
  const status = project.fields.find((f) => f.name === 'Status')
  const grouping = project.fields.find((f) => f.name === view.group)
  const groups = groupItems(items, grouping?.name ?? '', project.fields)
  const step = (direction: number) =>
    setCenter(zoom === 2 ? monthStart(center, direction * 12) : center + direction * axis.length)
  function select(field: Field, side: 'start' | 'end') {
    return (
      <Select
        size="small"
        value={field.name}
        aria-label={side === 'start' ? 'Start date field' : 'End date field'}
        onChange={(e) => onView({start: start.name, end: end.name, [side]: e.target.value})}
      >
        {available.map((f) => (
          <Select.Option key={f.id} value={f.name}>
            {f.name}
          </Select.Option>
        ))}
      </Select>
    )
  }
  return (
    <section className="rm-root" aria-label="Roadmap">
      <div className="rm-tools">
        <div className="rm-section">
          <CalendarIcon />
          {select(start, 'start')}
          <ArrowRightIcon />
          {select(end, 'end')}
          {!readOnly && (
            <Button size="small" variant="invisible" leadingVisual={PlusIcon} onClick={onAddField}>
              Add field
            </Button>
          )}
        </div>
        <div className="rm-section">
          <ButtonGroup>
            <IconButton
              icon={ChevronLeftIcon}
              aria-label="Previous period"
              size="small"
              onClick={() => step(-1)}
            />
            <Button size="small" onClick={() => setCenter(today())}>
              Today
            </Button>
            <IconButton icon={ChevronRightIcon} aria-label="Next period" size="small" onClick={() => step(1)} />
          </ButtonGroup>
          <SegmentedControl size="small" aria-label="Roadmap zoom" onChange={setZoom}>
            {scales.map((name, i) => (
              <SegmentedControl.Button key={name} selected={zoom === i}>
                {name}
              </SegmentedControl.Button>
            ))}
          </SegmentedControl>
        </div>
      </div>
      <div className="rm-scroll">
        <div className="rm-canvas">
          <div className="rm-grid" aria-hidden="true">
            {axis.ticks.map((t) => (
              <span key={t.d} data-weekend={t.weekend} style={t.style} />
            ))}
            {now >= axis.start && now < axis.end && <i style={{left: axis.percent(now - axis.start + 0.5)}} />}
          </div>
          <div className="rm-row rm-heading">
            <div className="rm-left">
              Title <CounterLabel>{items.length}</CounterLabel>
            </div>
            <div className="rm-axis">
              <div>
                {axis.periods.map((p) => (
                  <span key={p.d} style={p.style}>
                    {p.label}
                  </span>
                ))}
              </div>
              <div>
                {axis.ticks.map((t) => (
                  <span key={t.d} data-today={t.d <= now && now < t.next} style={t.style}>
                    {t.label}
                  </span>
                ))}
              </div>
            </div>
          </div>
          {groups.map((group) => {
            const key = grouping?.id + '/' + group.name
            const initial = grouping && groupValue(grouping, group.name)
            const label = group.name || 'No ' + grouping?.name
            return (
              <Fragment key={key}>
                {grouping && (
                  <div className="rm-row rm-group">
                    <div className="rm-left">
                      <button
                        className="plain rm-toggle"
                        aria-expanded={!collapsed.has(key)}
                        onClick={() => {
                          const next = new Set(collapsed)
                          if (!next.delete(key)) next.add(key)
                          setCollapsed(next)
                        }}
                      >
                        {collapsed.has(key) ? <ChevronRightIcon /> : <ChevronDownIcon />}
                        <span className="truncate" title={label}>
                          {label}
                        </span>
                        <CounterLabel>{group.items.length}</CounterLabel>
                      </button>
                      {!readOnly && initial && (
                        <IconButton
                          variant="invisible"
                          size="small"
                          disabled={writing}
                          aria-label={'Add item to ' + label}
                          icon={PlusIcon}
                          onClick={() => onAdd({initial: [initial]})}
                        />
                      )}
                    </div>
                  </div>
                )}
                {!collapsed.has(key) &&
                  group.items.map((item) => {
                    const option = status?.options?.find((o) => o.id === item.values[status.id])
                    return (
                      <div className="rm-row rm-item" key={item.id}>
                        <div className="rm-left">
                          <ItemIcon item={item} />
                          <button className="rm-title" title={item.title} onClick={() => onOpen(item)}>
                            {item.title}
                          </button>
                          {item.number && <span>#{item.number}</span>}
                          {!readOnly && fields.some((f) => editable(f, item)) && (
                            <IconButton
                              variant="invisible"
                              size="small"
                              aria-label={`Set dates for ${item.title}`}
                              icon={CalendarIcon}
                              disabled={writing}
                              onClick={() => setEditing(item.id)}
                            />
                          )}
                        </div>
                        <div className="rm-track">
                          <Track
                            item={item}
                            axis={axis}
                            fields={fields}
                            color={tint(option?.color ?? 'BLUE')}
                            jump={setCenter}
                            edit={() => setEditing(item.id)}
                            readOnly={readOnly}
                            onOpen={onOpen}
                            onDates={onDates}
                            onError={onError}
                            writing={writing}
                          />
                        </div>
                      </div>
                    )
                  })}
              </Fragment>
            )
          })}
          {!items.length && (
            <div className="rm-row">
              <div className="rm-left">No items in this view</div>
            </div>
          )}
          {!readOnly && (
            <div className="rm-row">
              <div className="rm-left">
                <Button variant="invisible" leadingVisual={PlusIcon} disabled={writing} onClick={() => onAdd()}>
                  Add item
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
      {editing && !readOnly && (
        <DateEditor
          item={editing}
          fields={fields}
          close={() => setEditing(undefined)}
          onDates={onDates}
          onError={onError}
          writing={writing}
        />
      )}
    </section>
  )
}
