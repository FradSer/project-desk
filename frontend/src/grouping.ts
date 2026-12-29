import {editContent, getItem, updateItems, type Edit, type ValueChange} from './actions'
import {displayValues} from './filters'
import {PartialWriteError} from './githubWrite'
import type {Field, IssueEdit, Item, Project} from './model'
import {choicesIn, editable, writableTypes} from './project'

// New items and cards dropped into a group must receive the same raw field value.
// A blank group deliberately clears any default supplied by the project.
export function groupValue(field: Field, name: string): ValueChange | undefined {
  if (!writableTypes.includes(field.type) || (field.isIssueField && !field.issueFieldId)) return
  if (!name) return {field, value: null}
  if (field.type === 'NUMBER') return Number.isFinite(+name) ? {field, value: +name} : undefined
  if (field.type === 'TEXT' || field.type === 'DATE') return {field, value: name}
  const option = field.options?.find((o) => o.name === name)
  if (option) return {field, value: option.id}
}

// GitHub stores one order across the project. Leave it untouched for a no-op
// drop and never use an archived item as the insertion anchor.
export function placement(all: Item[], rows: Item[], slot: number, id: string) {
  if (!rows.length || rows[slot]?.id === id || rows[slot - 1]?.id === id) return
  const active = all.filter((i) => !i.archived)
  const previous = active[active.findIndex((i) => i.id === id) - 1]?.id ?? null
  const others = active.filter((i) => i.id !== id)
  const after = slot ? rows[slot - 1].id : (others[others.findIndex((i) => i.id === rows[0].id) - 1]?.id ?? null)
  if (after !== previous) return after
}

type Move = {field: Field; from: string; to: string}
function replaceMember(ids: string[], from: string | undefined, to: string) {
  return [...new Set([...ids.filter((id) => id !== from), to])]
}

function issueChange(p: Project, item: Item, {field, from, to}: Move): IssueEdit {
  if (field.name === 'Assignees') {
    if (!to) return {assigneeIds: []}
    const actor = choicesIn(p).assignees.find((a) => a.login === to)
    if (!actor) throw Error('This assignee is no longer available.')
    const previous = item.assignees.find((a) => a.login === from)
    return {
      assigneeIds: replaceMember(
        item.assignees.map((a) => a.id),
        previous?.id,
        actor.id,
      ),
    }
  }
  if (field.name === 'Milestone') {
    const target = p.items.find((i) => i.repo?.id === item.repo?.id && i.milestone?.name === to)
    if (to && !target) throw Error('Choose a milestone from the same repository.')
    return {milestoneId: target?.milestone?.id ?? null}
  }
  if (field.name === 'Type') {
    const owner = item.repo?.nameWithOwner.split('/')[0]
    const target = p.items.find((i) => i.repo?.nameWithOwner.split('/')[0] === owner && i.issueType?.name === to)
    if (to && !target) throw Error('Choose a type from the same organization.')
    return {issueTypeId: target?.issueType?.id ?? null}
  }
  throw Error(`Cannot move cards between ${field.name} groups.`)
}

export function moveCard(id: string, moves: Move[], after?: string | null): Edit {
  return async (p, live) => {
    const item = getItem(p, id)
    if (item.archived || item.kind === 'Redacted') throw Error('This card is no longer available.')
    const changes: ValueChange[] = []
    let patch: IssueEdit | undefined
    for (const move of moves) {
      const {field, from, to} = move
      if (from === to) continue
      if (!editable(field, item)) throw Error(`${field.name} is read-only for this item.`)
      const current = displayValues(item, field.name, p.fields)
      if (from ? !current.includes(from) : current.length) throw Error('This card has moved. Try again.')
      const change = groupValue(field, to)
      if (!change) {
        if (writableTypes.includes(field.type)) throw Error('This field option is no longer available.')
        patch = issueChange(p, item, move)
        continue
      }
      if (field.type === 'MULTI_SELECT' && change.value && current.length) {
        const previous = field.options?.find((o) => o.name === from)
        const ids = String(item.values[field.id]).split(',')
        change.value = replaceMember(ids, previous?.id, String(change.value)).join(',')
      }
      changes.push(change)
    }
    if (patch) await editContent(id, patch, choicesIn(p))(p, live)
    try {
      await updateItems([id], changes, after)(p, live)
    } catch (error) {
      if (live && patch)
        throw new PartialWriteError('The issue was updated, but the card move was incomplete.', error)
      throw error
    }
  }
}
