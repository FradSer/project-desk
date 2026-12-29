import type {Choices, Field, Item, IssueEdit, Project, View} from './model'
import * as api from './githubWrite'
import {aggregateChildren, changeValue, editable, localId, reposition, timestamp, toLink} from './project'
import {initialValues} from './filters'

export type Edit = (p: Project, live: boolean) => Promise<void> | void
export type ValueChange = {field: Field; value: string | number | null}
export type AddInput = {title?: string; body?: string; repoId?: string; contentId?: string; parentId?: string}
export type AddContext = {
  initial?: ValueChange[]
  parent?: Item
  mode?: 'draft' | 'issue' | 'existing' | 'child'
  title?: string
}

export const getItem = (p: Project, id: string) => {
  const i = p.items.find((x) => x.id === id)
  if (!i) throw Error('This item is no longer in the project.')
  return i
}

function localStatus(p: Project, i: Item, name: string) {
  const status = p.fields.find((f) => f.name === 'Status')
  const opt = status?.options?.find((o) => o.name === name)
  if (status && opt) i.values[status.id] = opt.id
}

export function updateItems(ids: string[], changes: ValueChange[], after?: string | null): Edit {
  return async (p, live) => {
    const items = Array.from(new Set(ids), (id) => getItem(p, id))
    for (const i of items)
      for (const {field} of changes)
        if (!editable(field, i)) throw Error(`${field.name} cannot be edited for every selected item.`)
    let written = 0
    try {
      for (const i of items) {
        for (const {field, value} of changes) {
          if (String(i.values[field.id] ?? '') === String(value ?? '')) continue
          if (live) await api.setValue(p.id, i.id, field, value, i)
          changeValue(i, field, value)
          written++
        }
        if (after !== undefined && after !== i.id) {
          if (live) await api.moveItem(p.id, i.id, after)
          p.items = reposition(p.items, i.id, after)
          after = i.id
          written++
        }
      }
    } catch (e) {
      if (written && live)
        throw new api.PartialWriteError(`${written} changes saved. Refreshing the remaining items.`, e)
      throw e
    }
  }
}

export function editContent(id: string, patch: IssueEdit, choices?: Choices): Edit {
  return async (p, live) => {
    const i = getItem(p, id)
    if (live) await api.editItem(i, patch)
    if (patch.title !== undefined) i.title = patch.title
    if (patch.body !== undefined) i.body = patch.body
    if (patch.state) {
      i.state = patch.state
      i.closedAt = i.state === 'CLOSED' ? timestamp() : undefined
      if (!live) localStatus(p, i, i.state === 'CLOSED' ? 'Done' : 'Todo')
    }
    if (choices) {
      if (patch.labelIds) i.labels = choices.labels.filter((o) => patch.labelIds!.includes(o.id))
      if (patch.assigneeIds) i.assignees = choices.assignees.filter((a) => patch.assigneeIds!.includes(a.id))
      if (patch.milestoneId !== undefined) i.milestone = choices.milestones.find((o) => o.id === patch.milestoneId)
      if (patch.issueTypeId !== undefined) i.issueType = choices.issueTypes.find((o) => o.id === patch.issueTypeId)
    }
    i.updatedAt = timestamp()
    if (!live) aggregateChildren(p)
  }
}

export function changeMembership(ids: string[], action: 'archive' | 'restore' | 'remove'): Edit {
  return async (p, live) => {
    let count = 0
    const unique = Array.from(new Set(ids), (id) => getItem(p, id))
    for (const {id} of unique) {
      if (live) {
        try {
          await api.changeItem(p.id, id, action)
        } catch (e) {
          if (count) throw new api.PartialWriteError(`${count} items changed before the error.`, e)
          throw e
        }
      }
      if (action === 'remove') p.items = p.items.filter((i) => i.id !== id)
      else getItem(p, id).archived = action === 'archive'
      count++
    }
  }
}

export function addToProject(
  input: AddInput,
  v: View,
  changes: ValueChange[] = [],
  kind: Item['kind'] = 'Issue',
): Edit {
  return async (p, live) => {
    const draft = !input.repoId && !input.contentId
    const initial = new Map<string, ValueChange>(initialValues(v.filter, p.fields).map((c) => [c.field.id, c]))
    // A drop in “No status” explicitly clears the default supplied by the project.
    for (const change of changes) initial.set(change.field.id, change)
    const values = Array.from(initial.values()).filter(
      ({field}) => !field.isIssueField || (!draft && kind === 'Issue'),
    )
    if (input.contentId && p.items.some((i) => i.contentId === input.contentId))
      throw Error('This item is already in the project. Check archived items if it is hidden.')
    if (live) {
      await api.addItem(p.id, input, values)
      return
    }
    const repo =
      p.repositories.find((r) => r.id === input.repoId) ??
      p.items.find((item) => item.repo?.id === input.repoId)?.repo
    const id = localId()
    const i: Item = {
      id,
      contentId: input.contentId || id,
      kind: draft ? 'DraftIssue' : kind,
      title: input.title || '',
      body: input.body || '',
      number: draft ? undefined : Math.max(0, ...p.items.map((r) => r.number || 0)) + 1,
      state: 'OPEN',
      repo,
      archived: false,
      createdAt: timestamp(),
      updatedAt: timestamp(),
      author: p.viewer.login,
      assignees: [],
      labels: [],
      linked: [],
      values: {},
    }
    if (input.parentId) i.parent = toLink(p.items.find((r) => r.contentId === input.parentId)!)
    localStatus(p, i, 'Todo')
    for (const {field, value} of values) changeValue(i, field, value)
    p.items.push(i)
    aggregateChildren(p)
  }
}

export function editRelationship(parentId: string, childId: string, attach: boolean): Edit {
  return async (p, live) => {
    const parent = getItem(p, parentId)
    const child = p.items.find((i) => i.contentId === childId)
    if (attach && child) {
      if (child.parent) throw Error('This issue already has a parent.')
      let node: Item | undefined = parent
      const byContent = new Map(p.items.map((i) => [i.contentId, i]))
      while (node) {
        if (node.contentId === childId) throw Error('An issue cannot be its own ancestor.')
        node = node.parent ? byContent.get(node.parent.id) : undefined
      }
    }
    if (live) await (attach ? api.addSubIssue : api.removeSubIssue)(parent, childId)
    if (!child) return
    child.parent = attach ? toLink(parent) : undefined
    if (!live) aggregateChildren(p)
  }
}

export function renameField(view: View, name: string, next?: string): View {
  const by = (v?: string) => (v === name ? next : v)
  return {
    ...view,
    fields: view.fields.map(by).filter((n): n is string => !!n),
    sort: view.sort.flatMap((s) => {
      const f = by(s.field)
      return f ? [{...s, field: f}] : []
    }),
    group: by(view.group),
    column: by(view.column),
    slice: by(view.slice),
    sum: by(view.sum),
    start: by(view.start),
    end: by(view.end),
  }
}
