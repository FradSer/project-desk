import {afterEach, expect, mock, spyOn, test} from 'bun:test'
import {cellSelection, editMultiSelect} from './Cells'
import * as bridge from './bridge'
import {sample} from './demo'
import {PartialWriteError} from './githubWrite'
import type {Field} from './model'

afterEach(() => mock.restore())

const field: Field = {id: 'area', name: 'Area', type: 'MULTI_SELECT'}
const shared = {...field, isIssueField: true, issueFieldId: 'org-area'}

function pair() {
  const p = sample()
  const rows = p.items.slice(0, 2)
  rows[0].values.area = 'a'
  rows[1].values.area = 'b'
  return {p, rows, ids: rows.map((r) => r.id)}
}

test('mixed inputs do not inherit the first row and uniform inputs retain zero and commas', () => {
  const {rows} = pair()
  for (const [type, value] of [
    ['NUMBER', 0],
    ['TEXT', 'a,b'],
    ['DATE', '2026-12-31'],
  ] as const) {
    delete rows[0].values.area
    rows[1].values.area = value
    expect(cellSelection(rows, {...field, type}).text).toBeUndefined()
    expect(cellSelection([...rows].reverse(), {...field, type}).text).toBeUndefined()
    rows[0].values.area = value
    expect(cellSelection(rows, {...field, type}).text).toBe(String(value))
  }
})

test('Apply without touching mixed options sends no mutations, even with an empty first row', async () => {
  const {p, rows, ids} = pair()
  const send = spyOn(bridge, 'graphql').mockRejectedValue(new Error('Unexpected write'))
  for (const value of ['a', '']) {
    rows[0].values.area = value
    const original = cellSelection(rows, field)
    expect(original.picked).toEqual([])
    await editMultiSelect(ids, field, original, original.picked, original.mixed)(p, true)
  }
  expect(send).not.toHaveBeenCalled()
  expect(rows[1].values.area).toBe('b')
})

test('bulk additions preserve each current row and only explicit removals clear options', async () => {
  const {p, rows, ids} = pair()
  const original = cellSelection(rows, field)
  rows[1].values.area = 'b,new'
  const send = spyOn(bridge, 'graphql').mockResolvedValue({updateProjectV2ItemFieldValue: {}})
  await editMultiSelect(ids, field, original, ['c'], original.mixed)(p, true)
  expect(send.mock.calls.map(([, vars]) => vars?.input)).toEqual([
    {projectId: p.id, itemId: ids[0], fieldId: 'area', value: {multiSelectOptionIds: ['a', 'c']}},
    {projectId: p.id, itemId: ids[1], fieldId: 'area', value: {multiSelectOptionIds: ['b', 'new', 'c']}},
  ])
  const next = cellSelection(rows, field)
  expect(next.picked).toEqual(['c'])
  await editMultiSelect(ids, field, next, [], next.mixed)(p, false)
  expect(rows.map((i) => i.values.area)).toEqual(['a', 'b,new'])
  await editMultiSelect(ids, field, cellSelection(rows, field), [], [])(p, false)
  for (const row of rows) expect(row.values.area).toBeUndefined()
})

test('selecting or deselecting a mixed option leaves other mixed options alone', async () => {
  const {p, rows, ids} = pair()
  const original = cellSelection(rows, field)
  expect(original.mixed).toEqual(['a', 'b'])
  await editMultiSelect(ids, field, original, ['a'], ['b'])(p, false)
  expect(rows.map((i) => i.values.area)).toEqual(['a', 'b,a'])
  await editMultiSelect(ids, field, cellSelection(rows, field), ['a'], [])(p, false)
  expect(rows.map((i) => i.values.area)).toEqual(['a', 'a'])
  expect(cellSelection([rows[0]], field).picked).toEqual(['a'])
})

test('issue fields check permissions before writing and report a partially saved selection', async () => {
  const {p, rows, ids} = pair()
  const original = cellSelection(rows, shared)
  const edit = editMultiSelect(ids, shared, original, ['c'], original.mixed)
  const send = spyOn(bridge, 'graphql')
    .mockResolvedValueOnce({setIssueFieldValue: {}})
    .mockRejectedValue(new Error('Write failed'))
  rows[1].permissions = {fields: false}
  await expect(Promise.resolve(edit(p, true))).rejects.toThrow('every selected item')
  expect(send).not.toHaveBeenCalled()
  rows[1].permissions = {fields: true}
  await expect(Promise.resolve(edit(p, true))).rejects.toBeInstanceOf(PartialWriteError)
  expect(send.mock.calls[1][1]?.input).toEqual({
    issueId: rows[1].contentId,
    issueFields: [{fieldId: 'org-area', multiSelectOptionIds: ['b', 'c']}],
  })
  expect(rows.map((i) => i.values.area)).toEqual(['a,c', 'b'])
})
