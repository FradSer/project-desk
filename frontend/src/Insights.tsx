import {useMemo, useState} from 'react'
import {Button, CounterLabel, NavList, SegmentedControl, Select, TextInput, useConfirm} from '@primer/react'
import {
  GearIcon,
  GraphBarHorizontalIcon,
  GraphIcon,
  LinkExternalIcon,
  PlusIcon,
  SearchIcon,
  TableIcon,
  XCircleFillIcon,
} from '@primer/octicons-react'
import {filterItems, groupItems} from './filters'
import type {Field, Item, Project, View} from './model'
import {keyFor, localId, remember, stored} from './project'
import {tint} from './ui'
import './insights.css'

type Props = {project: Project; view?: View; live: boolean; openGitHub: () => void}
type Chart = {
  id: string
  name: string
  filter: string
  layout: 'Line' | 'Area' | 'Bar'
  by: string
  byId?: string
  sum: string
  period: number
}
const burn: Chart = {id: 'burn', name: 'Burn up', filter: 'is:issue', layout: 'Line', by: '', sum: '', period: 0}
const periods = ['2 weeks', '1 month', '3 months', 'Max']
const series = ['All', 'Completed'] as const
const day = 86_400_000
const dateLabel = new Intl.DateTimeFormat('en-US', {month: 'short', day: 'numeric', timeZone: 'UTC'})
const fullDate = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
})
const total = new Intl.NumberFormat(undefined, {maximumSignificantDigits: 12})

function calendarDay(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / day
}

// Count creation and completion events in chronological order, including the opening balance.
export function timeline(items: Item[], period: number, today = new Date()) {
  const created: number[] = [],
    closed: number[] = []
  for (const i of items) {
    const start = calendarDay(new Date(i.createdAt))
    if (!Number.isFinite(start)) continue
    created.push(start)
    const completed =
      i.kind === 'Issue' && i.state === 'CLOSED' && (!i.stateReason || i.stateReason === 'COMPLETED')
    if ((completed || i.state === 'MERGED') && i.closedAt) {
      const end = calendarDay(new Date(i.closedAt))
      if (end >= start) closed.push(end)
    }
  }
  created.sort((a, b) => a - b)
  closed.sort((a, b) => a - b)
  const now = calendarDay(today)
  let first = now - 13
  if (period === 3) first = Math.min(now - 1, created[0] ?? now)
  else if (period > 0) {
    const year = today.getFullYear(),
      month = today.getMonth() - (period === 1 ? 1 : 3)
    const previousDay = Math.min(today.getDate(), new Date(year, month + 1, 0).getDate())
    first = Date.UTC(year, month, previousDay + 1) / day
  }
  const steps = Math.min(365, now - first)
  let all = 0,
    completed = 0
  return Array.from({length: steps + 1}, (_, i) => {
    const date = first + Math.round((i * (now - first)) / steps)
    while (created[all] <= date) all++
    while (closed[completed] <= date) completed++
    return {date: date * day, All: all, Completed: completed}
  })
}

function History({items, period, area, table}: {items: Item[]; period: number; area: boolean; table: boolean}) {
  const rows = useMemo(() => timeline(items, period), [items, period])
  const [cursor, setCursor] = useState<number>()
  const [hidden, setHidden] = useState<string>()
  const last = rows.length - 1
  const index = Math.min(cursor ?? last, last)
  const active = rows[index]
  const visible = series.filter((name) => name !== hidden)
  const step = Math.max(1, Math.ceil(rows[last][visible[0]] / 5))
  const x = (i: number) => (100 * (rows[i].date - rows[0].date)) / (rows[last].date - rows[0].date)
  const y = (value: number) => (value * 20) / step
  const labelCount = Math.min(last, 5)
  const format = rows[last].date - rows[0].date >= day * 365 ? fullDate : dateLabel

  if (table)
    return (
      <table className="ins-data">
        <thead>
          <tr>
            <th>Date</th>
            {series.map((s) => (
              <th key={s}>{s}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.date}>
              <td>{fullDate.format(row.date)}</td>
              {series.map((s) => (
                <td key={s}>{row[s]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    )

  return (
    <>
      <div
        className="ins-plot"
        role="slider"
        tabIndex={0}
        aria-label="Read counts by date"
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={index}
        aria-valuetext={[fullDate.format(active.date), ...visible.map((s) => s + ' ' + active[s])].join(', ')}
        onFocus={() => setCursor(index)}
        onBlur={() => setCursor(undefined)}
        onPointerLeave={() => setCursor(undefined)}
        onPointerMove={(e) => {
          const bounds = e.currentTarget.getBoundingClientRect()
          setCursor(Math.max(0, Math.round(((e.clientX - bounds.left) / bounds.width) * last)))
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') setCursor(Math.max(0, index - 1))
          else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') setCursor(Math.min(last, index + 1))
          else if (e.key === 'Home') setCursor(0)
          else if (e.key === 'End') setCursor(last)
          else return
          e.preventDefault()
        }}
      >
        {[0, 1, 2, 3, 4, 5].map((n) => (
          <div key={n} className="ins-rule" style={{bottom: n * 20 + '%'}}>
            <span>{n * step}</span>
          </div>
        ))}
        {Array.from({length: labelCount + 1}, (_, n) => {
          const i = Math.round((n * last) / labelCount)
          return (
            <span className="ins-date" key={i} style={{left: x(i) + '%'}}>
              {format.format(rows[i].date)}
            </span>
          )
        })}
        <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {visible.map((s) => {
            const path = 'M' + rows.map((r, i) => x(i) + ',' + (100 - y(r[s]))).join(' L')
            return (
              <g key={s} className={'ins-' + s}>
                {area && <path d={path + ' V100 H0 Z'} fill="currentColor" fillOpacity=".12" />}
                <path
                  d={path}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            )
          })}
        </svg>
        {cursor !== undefined && (
          <div className="ins-cursor" style={{left: x(index) + '%'}}>
            {visible.map((s) => (
              <i key={s} className={'ins-' + s} style={{bottom: y(active[s]) + '%'}} />
            ))}
            <div className="ins-tip" style={index > last / 2 ? {right: 12} : {left: 12}}>
              <strong>{fullDate.format(active.date)}</strong>
              {visible.map((s) => (
                <div key={s}>
                  <span className={'ins-' + s}>{s}</span>
                  {active[s]}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      <div className="ins-legend">
        {series.map((s) => (
          <button
            key={s}
            aria-pressed={s !== hidden}
            aria-disabled={!!hidden && hidden !== s}
            onClick={() => {
              if (!hidden || hidden === s) setHidden(hidden ? undefined : s)
            }}
          >
            <i className={'ins-' + s} />
            {s}
          </button>
        ))}
      </div>
    </>
  )
}

function Breakdown({
  items,
  fields,
  by,
  sum,
  table,
}: {
  items: Item[]
  fields: Field[]
  by: string
  sum?: Field
  table: boolean
}) {
  const field = fields.find((f) => f.name === by)
  const rows = groupItems(items, by, fields).map(({name, items}) => ({
    name: name || 'No ' + by,
    color: field?.options?.find((o) => o.name === name)?.color,
    value: sum ? items.reduce((n, item) => n + Number(item.values[sum.id] ?? 0), 0) : items.length,
  }))
  const min = Math.min(0, ...rows.map((r) => r.value))
  const range = Math.max(0, ...rows.map((r) => r.value)) - min || 1
  return (
    <table className={'ins-data' + (table ? '' : ' ins-bars')}>
      <thead>
        <tr>
          <th>{by}</th>
          {!table && <th aria-label="Bar" />}
          <th>{sum ? 'Sum of ' + sum.name : 'Items'}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({name, color, value}, i) => (
          <tr key={i}>
            <td>{name}</td>
            {!table && (
              <td>
                <div className="ins-track">
                  <div
                    style={{
                      marginLeft: (100 * (Math.min(0, value) - min)) / range + '%',
                      width: (100 * Math.abs(value)) / range + '%',
                      background: color ? tint(color) : undefined,
                    }}
                  />
                </div>
              </td>
            )}
            <td>{total.format(value)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function readCharts(value: unknown, fields: Field[]): Chart[] {
  const charts = new Map([[burn.id, burn]])
  if (Array.isArray(value))
    for (const c of value) {
      if (
        !c ||
        !['Line', 'Area', 'Bar'].includes(c.layout) ||
        !['id', 'name', 'filter', 'by', 'sum'].every((k) => typeof c[k] === 'string') ||
        !c.id ||
        !c.name.trim() ||
        (c.id === burn.id ? c.layout === 'Bar' : charts.has(c.id))
      )
        continue
      // Older charts used just the name. Keep that label for fields that are later removed.
      const byId = typeof c.byId === 'string' ? c.byId : fields.find((f) => f.name === c.by)?.id
      const period = Number.isInteger(c.period) && periods[c.period] ? c.period : 0
      charts.set(c.id, {
        id: c.id,
        name: c.name,
        layout: c.layout,
        filter: c.filter,
        by: c.by,
        sum: c.sum,
        byId,
        period,
      })
    }
  return [...charts.values()]
}

export function Insights(props: Props) {
  const key = keyFor(props.project) + ':charts'
  return <Charts {...props} storageKey={key} key={key + ':' + props.view?.id} />
}

function Charts({project, view, live, openGitHub, storageKey}: Props & {storageKey: string}) {
  const confirm = useConfirm()
  const [charts, setCharts] = useState(() => readCharts(stored(storageKey, null), project.fields))
  const categories = [
    ...new Set([
      ...project.fields
        .filter((f) => !['Title', 'Reviewers', 'Linked pull requests', 'Sub-issues progress'].includes(f.name))
        .map((f) => f.name),
      'Repository',
      'Assignees',
      'Labels',
      'Type',
      'Milestone',
    ]),
  ]
  const numbers = project.fields.filter((f) => f.type === 'NUMBER')
  const grouping = (by: string) => ({by, byId: project.fields.find((f) => f.name === by)?.id})
  function create(source?: View): Chart {
    const by =
      [source?.group, source?.column, 'Status'].find((name) => name && categories.includes(name)) ?? categories[0]
    return {
      id: localId(),
      name: source?.name ?? 'Chart ' + charts.length,
      layout: 'Bar',
      ...grouping(by),
      period: 0,
      filter: source?.filter ?? '',
      sum: numbers.find((f) => f.name === source?.sum || f.id === source?.sum)?.id ?? '',
    }
  }
  const [chart, setChart] = useState(() => (view ? create(view) : charts[0]))
  const [table, setTable] = useState(false)
  const [editing, setEditing] = useState(!!view)
  const [error, setError] = useState('')
  const saved = charts.find((c) => c.id === chart.id)
  const custom = saved ? charts.slice(1) : [...charts.slice(1), chart]
  const dirty = JSON.stringify(chart) !== JSON.stringify(saved)
  const history = chart.layout !== 'Bar'
  const isDefault = chart.id === burn.id
  const by = chart.byId ? (project.fields.find((f) => f.id === chart.byId)?.name ?? '') : chart.by
  const sum = numbers.find((f) => f.id === chart.sum)
  const problem = history
    ? ''
    : !categories.includes(by)
      ? chart.by + ' is no longer available. Choose another grouping in Configure.'
      : chart.sum && !sum
        ? 'This number field is unavailable. Choose another measure in Configure.'
        : ''
  const canSave = dirty && !!chart.name.trim() && !problem
  const items = useMemo(
    () =>
      filterItems(
        project.items.filter((i) => !i.archived && i.kind !== 'Redacted'),
        chart.filter,
        project.fields,
        project.viewer.login,
      ),
    [project, chart.filter],
  )

  function select(next: Chart, edit = false) {
    setChart(next)
    setEditing(edit)
    if (chart.id !== next.id) setTable(false)
    setError('')
  }
  async function navigate(next: Chart, edit = false) {
    if (chart.id === next.id) return
    if (
      dirty &&
      !(await confirm({
        title: 'Discard chart changes?',
        content: 'Your changes have not been saved.',
        confirmButtonContent: 'Discard changes',
        confirmButtonType: 'danger',
      }))
    )
      return
    select(next, edit)
  }
  function store(next: Chart[], selected: Chart) {
    try {
      remember(storageKey, next)
      setCharts(next)
      select(selected)
    } catch {
      setError('The chart could not be saved on this device.')
    }
  }
  function save() {
    const updated = {...chart, name: chart.name.trim(), by: by || chart.by}
    store(saved ? charts.map((c) => (c.id === chart.id ? updated : c)) : [...charts, updated], updated)
  }
  async function remove() {
    if (
      await confirm({
        title: 'Delete chart?',
        content: 'Remove “' + chart.name + '” from this device?',
        confirmButtonContent: 'Delete chart',
        confirmButtonType: 'danger',
      })
    )
      store(
        charts.filter((c) => c.id !== chart.id),
        charts[0],
      )
  }

  return (
    <section
      className="insights"
      aria-label="Project insights"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && !e.nativeEvent.isComposing) {
          e.preventDefault()
          if (canSave) save()
        }
      }}
    >
      <NavList className="ins-nav" aria-label="Charts">
        <NavList.Group title="Default charts">
          <NavList.Item
            as="button"
            aria-current={isDefault ? 'page' : undefined}
            onClick={() => navigate(charts[0])}
          >
            <NavList.LeadingVisual>
              <GraphIcon />
            </NavList.LeadingVisual>
            Burn up
          </NavList.Item>
        </NavList.Group>
        <NavList.Group title="Custom charts">
          {custom.map((c) => (
            <NavList.Item
              as="button"
              key={c.id}
              aria-current={chart.id === c.id ? 'page' : undefined}
              onClick={() => navigate(c)}
            >
              <NavList.LeadingVisual>
                {c.layout === 'Bar' ? <GraphBarHorizontalIcon /> : <GraphIcon />}
              </NavList.LeadingVisual>
              {c.name || 'Untitled chart'}
            </NavList.Item>
          ))}
          <NavList.Item as="button" onClick={() => navigate(create(), true)}>
            <NavList.LeadingVisual>
              <PlusIcon />
            </NavList.LeadingVisual>
            New chart
          </NavList.Item>
        </NavList.Group>
      </NavList>
      <div className="ins-scroll">
        <div className="ins-main">
          <div className="ins-heading">
            <h2>{chart.name || 'Untitled chart'}</h2>
            <Button leadingVisual={GearIcon} aria-expanded={editing} onClick={() => setEditing(!editing)}>
              Configure
            </Button>
          </div>
          <p>
            {history
              ? 'Track the total number of items and how many have been completed over time.'
              : 'Current items grouped by ' + (by || chart.by) + '.'}
          </p>
          <div className="ins-filter">
            <TextInput
              block
              aria-label="Filter chart"
              leadingVisual={SearchIcon}
              value={chart.filter}
              placeholder="Filter by keyword or by field"
              onChange={(e) => setChart({...chart, filter: e.target.value})}
              trailingVisual={<CounterLabel>{items.length}</CounterLabel>}
              trailingAction={
                chart.filter ? (
                  <TextInput.Action
                    icon={XCircleFillIcon}
                    aria-label="Clear filter"
                    onClick={() => setChart({...chart, filter: ''})}
                  />
                ) : undefined
              }
            />
            {dirty && (
              <>
                <Button onClick={() => select(saved ?? charts[0])}>Discard</Button>
                <Button variant="primary" disabled={!canSave} onClick={save}>
                  Save changes
                </Button>
              </>
            )}
          </div>
          {error && <p role="alert">{error}</p>}
          <div className="ins-tools">
            {history && (
              <SegmentedControl aria-label="Time period" onChange={(period) => setChart({...chart, period})}>
                {periods.map((p, i) => (
                  <SegmentedControl.Button key={p} selected={chart.period === i}>
                    {p}
                  </SegmentedControl.Button>
                ))}
              </SegmentedControl>
            )}
            <SegmentedControl aria-label="Display as" onChange={(i) => setTable(i === 1)}>
              <SegmentedControl.IconButton
                aria-label="Chart"
                selected={!table}
                icon={history ? GraphIcon : GraphBarHorizontalIcon}
              />
              <SegmentedControl.IconButton aria-label="Table" selected={table} icon={TableIcon} />
            </SegmentedControl>
          </div>
          {problem ? (
            <p role="alert">{problem}</p>
          ) : !items.length ? (
            <div className="ins-empty">No items match this filter.</div>
          ) : history ? (
            <History
              key={chart.id}
              items={items}
              period={chart.period}
              area={chart.layout === 'Area'}
              table={table}
            />
          ) : (
            <Breakdown items={items} fields={project.fields} by={by} sum={sum} table={table} />
          )}
          <div className="ins-note">
            Charts are saved on this device.{' '}
            {history
              ? 'Estimated from creation and closing dates of current items. Project membership changes and reopenings are unavailable.'
              : 'Items with multiple values count once in each matching group.'}
            {history && chart.period === 3 && ' Max shows up to 366 sample dates.'}
            {live && (
              <Button size="small" variant="link" trailingVisual={LinkExternalIcon} onClick={openGitHub}>
                {history ? 'View history on GitHub' : 'Open GitHub Insights'}
              </Button>
            )}
          </div>
        </div>
      </div>
      {editing && (
        <aside className="ins-settings" aria-label="Configure chart">
          <h3>Configure chart</h3>
          {!isDefault && (
            <label>
              Chart name
              <TextInput
                block
                autoFocus
                value={chart.name}
                maxLength={100}
                onChange={(e) => setChart({...chart, name: e.target.value})}
              />
            </label>
          )}
          <label>
            Layout
            <Select
              block
              value={chart.layout}
              onChange={(e) => setChart({...chart, layout: e.target.value as Chart['layout']})}
            >
              {!isDefault && <Select.Option value="Bar">Bar</Select.Option>}
              <Select.Option value="Line">Line</Select.Option>
              <Select.Option value="Area">Area</Select.Option>
            </Select>
          </label>
          {history ? (
            <p>Time on the X-axis, item count on the Y-axis.</p>
          ) : (
            <>
              <label>
                Group by
                <Select block value={by} onChange={(e) => setChart({...chart, ...grouping(e.target.value)})}>
                  {!categories.includes(by) && (
                    <Select.Option value={by} disabled>
                      {chart.by} (removed)
                    </Select.Option>
                  )}
                  {categories.map((name) => (
                    <Select.Option key={name} value={name}>
                      {name}
                    </Select.Option>
                  ))}
                </Select>
              </label>
              <label>
                Measure
                <Select block value={chart.sum} onChange={(e) => setChart({...chart, sum: e.target.value})}>
                  {chart.sum && !sum && (
                    <Select.Option value={chart.sum} disabled>
                      Removed number field
                    </Select.Option>
                  )}
                  <Select.Option value="">Count of items</Select.Option>
                  {numbers.map((f) => (
                    <Select.Option key={f.id} value={f.id}>
                      Sum of {f.name}
                    </Select.Option>
                  ))}
                </Select>
              </label>
            </>
          )}
          <p>Changes are saved on this device.</p>
          {isDefault && (
            <Button
              disabled={chart.layout === burn.layout && chart.filter === burn.filter && chart.period === 0}
              onClick={() => setChart({...chart, ...burn})}
            >
              Restore defaults
            </Button>
          )}
          {!isDefault && saved && (
            <Button variant="danger" onClick={remove}>
              Delete chart
            </Button>
          )}
        </aside>
      )}
    </section>
  )
}
