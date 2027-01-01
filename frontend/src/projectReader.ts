import {editableProjectField} from './aiContext'
import {displayValues, fieldQualifier, filterItems, terms} from './filters'
import type {Field, Item, Project, View} from './model'
import {distinct} from './project'
import {viewResults, viewRows} from './viewRows'

type Query = {query: string; view?: string; offset?: number}

const structured = new Set(['SINGLE_SELECT', 'MULTI_SELECT', 'ITERATION', 'NUMBER', 'DATE'])
const attributes = new Set([
  'assignee',
  'author',
  'repo',
  'label',
  'milestone',
  'reviewers',
  'type',
  'reason',
  'created',
  'updated',
  'closed',
])
const qualifiers = new Set([...attributes, 'parent-issue', 'linked-pull-requests'])

function short(value: string, limit = 128) {
  const text = value
    .slice(0, limit)
    .replace(/[\x00-\x1f\ud800-\udfff]/gu, ' ')
    .replace(/https?:\/\/\S+/gi, '[link]')
  return value.length > limit ? text + '…' : text
}

// Bound serialized tool output, including quotes, long labels and multivalued fields.
function page<T, U>(source: T[], describe: (record: T) => U, offset = 0, budget = 4200) {
  if (!Number.isSafeInteger(offset) || offset < 0) throw Error('Use a nonnegative integer offset.')
  const items: U[] = []
  for (let i = offset; i < source.length && items.length < 20; i++) {
    const item = describe(source[i])
    budget -= JSON.stringify(item).length + 1
    if (budget < 0) break
    items.push(item)
  }
  const next = offset + items.length
  return {total: source.length, offset, nextOffset: next < source.length ? next : undefined, items}
}

function values(item: Item, field: Field) {
  return displayValues(item, field.name, [field]).filter((value) => {
    if (field.type === 'NUMBER') return !!value.trim() && Number.isFinite(Number(value))
    if (field.type === 'DATE') return /^\d{4}-\d{2}-\d{2}$/.test(value)
    return true
  })
}

function validateFilter(text: string, fields: Field[]) {
  const parsed = terms(text)
  const supported = (key: string) =>
    qualifiers.has(key) || fields.filter((f) => fieldQualifier(f.name) === key).length === 1
  const valid = parsed.every(({key, args}) => {
    if (!key || key === 'title') return true
    if (key === 'has' || key === 'no') return args.every((name) => supported(fieldQualifier(name)))
    if (key === 'is') return args.every((kind) => /^(issue|pr|draft|closed|merged|open)$/i.test(kind))
    if (key === 'last-updated') return args.every((date) => /^\d+days?$/i.test(date))
    return supported(key)
  })
  if (!parsed.length || !valid)
    throw Error('Unknown or unsupported filter. Check the field list or search by title or #number.')
}

// These handles are stable only within a turn. Raw node IDs stay in the app.
export function createProjectReader(p: Project, view: View, visible: Item[], tableOrder?: string[]) {
  const accessible = distinct(p.items.filter((i) => !i.archived && i.kind !== 'Redacted'))
  const content = new Set(accessible.map((i) => i.contentId))
  // A link in GitHub may reference a private repository or an archived item.
  const items = accessible.map((item) => {
    if (!item.parent && !item.linked.length) return item
    return {
      ...item,
      parent: item.parent && content.has(item.parent.id) ? item.parent : undefined,
      linked: item.linked.filter((pr) => content.has(pr.id)),
    }
  })
  const byId = new Map(items.map((i) => [i.id, i]))
  const rows = new Map(items.map((i, index) => [i.id, index + 1]))
  const current = distinct(visible.flatMap((item) => byId.get(item.id) ?? []))
  const positions = new Map<string, number[]>()
  if (view.layout === 'TABLE_LAYOUT')
    tableOrder?.forEach((id, index) => {
      if (!positions.has(id)) positions.set(id, [])
      positions.get(id)!.push(index + 1)
    })

  const fields = p.fields.filter(
    (f) =>
      !['TEXT', 'URL'].includes(f.type) &&
      fieldQualifier(f.name) !== 'url' &&
      (structured.has(f.type) || attributes.has(fieldQualifier(f.name))),
  )
  const status = fields.find((f) => f.name === 'Status')
  const priority = fields.find((f) => f.name === 'Priority')

  function overview({section, offset}: {section: string; offset?: number}) {
    switch (section) {
      case 'project':
        return {
          project: short(p.title),
          owner: short(p.owner),
          number: p.number,
          viewer: short(p.viewer.login),
          currentView: short(view.name),
          visible: current.length,
          total: items.length,
          open: filterItems(items, 'is:open', fields, p.viewer.login).length,
          unassigned: items.filter((item) => !item.assignees.length).length,
          canUpdate: p.canUpdate,
          updatedAt: short(p.updatedAt, 32),
        }
      case 'views':
        return page(p.views, (v) => ({name: short(v.name, 256), number: v.number, layout: v.layout}), offset)
      case 'fields':
        return page(
          fields,
          (f) => ({
            name: short(f.name, 256),
            type: f.type,
            filter: short(fieldQualifier(f.name), 256),
            editable:
              p.canUpdate &&
              editableProjectField(f) &&
              p.fields.filter((other) => other.name === f.name).length === 1,
            options: f.options?.length,
          }),
          offset,
        )
      case 'options':
        return page(
          fields
            .filter((f) => structured.has(f.type))
            .flatMap((field) => (field.options ?? []).map((o) => ({field, o}))),
          ({field, o}) => ({
            field: short(field.name, 256),
            name: short(o.name, 256),
            startDate: o.startDate && short(o.startDate, 10),
            duration: o.duration,
          }),
          offset,
        )
      case 'updates':
        return page(
          p.statusUpdates,
          (u) => ({
            status: short(u.status),
            author: u.author && short(u.author),
            createdAt: short(u.createdAt, 32),
            startDate: u.startDate && short(u.startDate, 10),
            targetDate: u.targetDate && short(u.targetDate, 10),
          }),
          offset,
        )
      default:
        throw Error('Choose project, fields, options, views or updates.')
    }
  }

  function scope(name: string) {
    if (!name) return items
    if (name === 'current') return current
    const views = p.views.filter((v) => v.name.toLowerCase() === name.toLowerCase())
    if (views.length !== 1) throw Error('Use a unique saved view name from the views list.')
    const [saved] = views
    if (saved.filter.trim()) validateFilter(saved.filter, p.fields)
    const matches = viewResults({...p, items}, saved.filter, saved.sort)
    // Saved view filters include all matching children, independent of local disclosure state.
    return saved.layout === 'BOARD_LAYOUT'
      ? viewRows(p, saved, matches, new Set(), new Set()).visibleItems
      : matches
  }

  function find({query, view: name = ''}: Query) {
    if (typeof query !== 'string' || query.length > 512 || typeof name !== 'string' || name.length > 256)
      throw Error('Use a filter of up to 512 characters and a view name of up to 256.')
    const candidates = scope(name.trim())
    const text = query.trim()
    if (!text) return candidates
    const row = /^row:([1-9]\d*)$/i.exec(text)
    if (row) {
      if (name.trim() !== 'current' || view.layout !== 'TABLE_LAYOUT' || !tableOrder)
        throw Error(
          'Use row:N in the current table view only when its order is unchanged. Otherwise search by reference.',
        )
      return current.filter((i) => i.id === tableOrder[Number(row[1]) - 1])
    }
    const ref = /^(?:([\w.-]+\/[\w.-]+))?#([1-9]\d*)$/.exec(text)
    if (ref)
      return candidates.filter(
        (i) =>
          i.number === Number(ref[2]) &&
          (!ref[1] || i.repo?.nameWithOwner.toLowerCase() === ref[1].toLowerCase()),
      )

    // Passing only structured fields keeps free-text searches out of private notes.
    validateFilter(text, fields)
    return filterItems(candidates, text, fields, p.viewer.login)
  }

  function reference(item: Item) {
    return {row: rows.get(item.id)!, repo: item.repo && short(item.repo.nameWithOwner), number: item.number}
  }

  function summary(item: Item) {
    const tableRows = positions.get(item.id)
    return {
      ...reference(item),
      tableRows: tableRows?.slice(0, 12),
      title: short(item.title, 180),
      kind: item.kind,
      state: short(item.state, 20),
      status: status && values(item, status).map((s) => short(s, 80))[0],
      priority: priority && values(item, priority).map((s) => short(s, 80))[0],
      assignees: item.assignees.slice(0, 4).map((a) => short(a.login, 48)),
    }
  }

  function detail({row, offset}: {row: number; offset?: number}) {
    const item = items[row - 1]
    if (!Number.isSafeInteger(row) || !item) throw Error('Use a row returned by project search.')
    const details = fields.flatMap((field) => {
      const data = values(item, field)
      return data.length ? [{field: short(field.name), value: short(data.join(', '), 192)}] : []
    })
    const prs = new Set(item.linked.map((link) => link.id))
    function relationship(candidate: Item) {
      if (candidate.contentId === item.parent?.id) return 'parent'
      if (candidate.parent?.id === item.contentId) return 'child'
      if (prs.has(candidate.contentId)) return 'linked pull request'
      if (candidate.linked.some((link) => link.id === item.contentId)) return 'linked issue'
    }
    const relations = items.flatMap((candidate) => {
      const relation = relationship(candidate)
      return relation ? [{relation, ...reference(candidate)}] : []
    })
    const records = page([...details, ...relations], (entry) => entry, offset, 2700)
    const original = accessible[row - 1]
    const outside =
      original.parent !== item.parent ||
      original.linked.length !== item.linked.length ||
      (item.progress?.total ?? 0) > relations.filter((r) => r.relation === 'child').length
    return {
      ...summary(item),
      author: item.author && short(item.author, 48),
      createdAt: short(item.createdAt, 32),
      updatedAt: short(item.updatedAt, 32),
      closedAt: item.closedAt && short(item.closedAt, 32),
      fields: records.items.filter((entry) => 'field' in entry),
      relationships: records.items.filter((entry) => 'relation' in entry),
      otherRelationshipsOutsideProject: outside || undefined,
      nextOffset: records.nextOffset,
    }
  }

  function stats(input: Query & {groupBy: string}) {
    if (typeof input.groupBy !== 'string' || input.groupBy.length > 256)
      throw Error('Use a field name of up to 256 characters.')
    const key = fieldQualifier(input.groupBy)
    const fieldsByName = fields.filter((f) => fieldQualifier(f.name) === key)
    if (
      fieldsByName.length > 1 ||
      (!fieldsByName.length && key !== 'state' && key !== 'kind' && !attributes.has(key))
    )
      throw Error('Group by state, kind, assignee, repo, label, author or a unique structured project field.')
    const matches = find(input)
    const counts = new Map<string, number>()
    for (const item of matches) {
      const names =
        key === 'kind' || key === 'state'
          ? [item[key]]
          : fieldsByName.length
            ? values(item, fieldsByName[0])
            : displayValues(item, key, [])
      for (const name of new Set(names.length ? names : [''])) counts.set(name, (counts.get(name) ?? 0) + 1)
    }
    const groups = page(
      Array.from(counts),
      ([name, count]) => ({name: short(name, 256), count}),
      input.offset,
    )
    return {
      total: matches.length,
      groupBy: short(input.groupBy),
      groups: groups.items,
      groupCount: groups.total,
      offset: groups.offset,
      nextOffset: groups.nextOffset,
    }
  }

  function search(input: Query, description?: string) {
    const matches = find(input)
    const text = description?.toLowerCase()
    return page(
      text ? matches.filter((i) => i.body.toLowerCase().includes(text)) : matches,
      summary,
      input.offset,
    )
  }

  return {items, overview, search, stats, detail}
}
