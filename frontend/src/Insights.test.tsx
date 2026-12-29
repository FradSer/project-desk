import {expect, test} from 'bun:test'
import {renderToStaticMarkup} from 'react-dom/server'
import {sample} from './demo'
import {Insights, readCharts, timeline} from './Insights'
import {Markdown, projectChanges} from './ProjectPanels'

test('Burn up keeps the opening balance and counts completed issues and merged pull requests only', () => {
  const date = (n: number) => new Date(2024, 2, n, 23, 59).toISOString()
  const issue = {...sample().items[0], createdAt: date(1), closedAt: date(5), state: 'CLOSED'}
  const rows = timeline(
    [
      issue,
      {...issue, stateReason: 'NOT_PLANNED'},
      {...issue, kind: 'PullRequest'},
      {...issue, kind: 'PullRequest', state: 'MERGED', createdAt: date(20), closedAt: date(31)},
      {...issue, state: 'OPEN', createdAt: date(31)},
    ],
    0,
    new Date(2024, 2, 31),
  )
  expect(rows).toHaveLength(14)
  expect(rows[0]).toEqual({date: Date.UTC(2024, 2, 18), All: 3, Completed: 1})
  expect(rows.at(-1)).toEqual({date: Date.UTC(2024, 2, 31), All: 5, Completed: 2})
})

test('Calendar ranges handle leap years and Max samples both endpoints despite invalid dates', () => {
  const today = new Date(2024, 1, 29)
  expect(timeline([], 1, today)[0].date).toBe(Date.UTC(2024, 0, 30))
  expect(timeline([], 3, today)).toHaveLength(2)
  const item = {...sample().items[0], createdAt: new Date(2020, 1, 29).toISOString()}
  const rows = timeline([{...item, createdAt: ''}, item], 3, today)
  expect(rows).toHaveLength(366)
  expect(rows[0]).toEqual({date: Date.UTC(2020, 1, 29), All: 1, Completed: 0})
  expect(rows.at(-1)?.date).toBe(Date.UTC(2024, 1, 29))
})

test('Recover valid saved charts, retain periods and prefer a stable ID over a reused field name', () => {
  const chart = {id: 'chart', name: 'Estimates', layout: 'Bar', filter: '', by: 'Priority', sum: 'points'}
  const data = [
    {...chart, id: 'burn'},
    null,
    chart,
    chart,
    {...chart, id: 'invalid', name: 5},
    {...chart, id: 'new', byId: 'previous', period: 3},
    {...chart, id: 'other', period: -1},
  ]
  const charts = readCharts(data, sample().fields)
  expect(charts.map((c) => c.id)).toEqual(['burn', 'chart', 'new', 'other'])
  expect(charts[0].layout).toBe('Line')
  expect(charts.map((c) => c.period)).toEqual([0, 0, 3, 0])
  expect(charts[1].byId).toBe('priority')
  expect(charts[2].byId).toBe('previous')
})

test('Generated charts inherit text groups, measures and filters, and skip archived or inaccessible items', () => {
  const p = sample()
  const item = {...p.items[0], values: {notes: 'Review', points: 0.0001}}
  p.items = [item, {...item, archived: true}, {...item, kind: 'Redacted'}, {...item, state: 'CLOSED'}]
  const view = {...p.views[0], group: 'Notes', sum: 'Estimate', filter: 'is:open'}
  const html = renderToStaticMarkup(<Insights project={p} view={view} live={false} openGitHub={() => {}} />)
  expect(html).toContain('<th>Notes</th>')
  expect(html).toContain('<th>Sum of Estimate</th>')
  expect(html).toContain('<td>Review</td>')
  expect(html).toContain('<td>' + (0.0001).toLocaleString(undefined, {maximumSignificantDigits: 12}) + '</td>')
})

test('Project edits preserve unrelated refreshed fields and reject changes to the same field', () => {
  const edits = {title: {original: 'Old', value: ' New '}, readme: {original: 'A', value: 'B'}}
  expect(projectChanges({title: 'Old', readme: 'B', shortDescription: 'Remote'}, edits)).toEqual({title: 'New'})
  expect(() => projectChanges({title: 'Old', readme: 'Remote'}, edits)).toThrow('changed')
})

test('Markdown renders GFM and HTTPS links without loading images or executing embedded HTML', () => {
  const source =
    '~~done~~ [link](https://example.com) ![image](https://example.com/img) [unsafe](http://example.com) <script>x</script>'
  const html = renderToStaticMarkup(<Markdown>{source}</Markdown>)
  expect(html).toContain('<del>done</del>')
  expect(html).toContain('target="_blank" rel="noreferrer"')
  expect(html).not.toMatch(/<img|<script|http:\/\//)
})
