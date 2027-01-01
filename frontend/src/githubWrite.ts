import {graphql} from './bridge'
import {fieldDate, fieldNumber, message} from './project'
import {fieldFragment, toField, type RawField} from './githubRead'
import type {Field, IssueEdit, Item, ItemPermissions, NewField, SummaryEdit, Target, View} from './model'

// GitHub mutations use a single input object named after the operation.
// Only operation names and selections defined here go into the document.
async function mutate<T = unknown>(name: string, input: object, selection = 'clientMutationId'): Promise<T> {
  const operation = name.charAt(0).toUpperCase() + name.slice(1)
  const result = await graphql<Record<string, T>>(
    `mutation ${operation}($input: ${operation}Input!) { ${name}(input: $input) { ${selection} } }`,
    {input},
  )
  const payload = result[name]
  if (!payload) throw new PartialWriteError(`GitHub did not confirm ${operation}.`, 'Refresh before retrying.')
  return payload
}

// A retry of the original action could create a duplicate issue, view or project.
export class PartialWriteError extends Error {
  constructor(
    summary: string,
    cause: unknown,
    readonly itemId?: string,
  ) {
    super(`${summary} ${message(cause)}`, {cause})
  }
}

// Request the ID and require GitHub to confirm it before any dependent mutation.
async function createNode<T extends {id: string}>(
  name: string,
  input: object,
  key: string,
  fields: string,
  kind = key,
): Promise<T> {
  const payload = await mutate<Record<string, T | null>>(name, input, `${key} { ${fields} }`)
  const value = payload[key]
  if (!value?.id)
    throw new PartialWriteError(`GitHub did not return the ${kind} ID.`, 'Refresh before trying again.')
  return value
}

// The original write has already succeeded. Preserve its details if a later step fails.
async function followUp<T>(write: Promise<T>, message: string, itemId?: string) {
  try {
    return await write
  } catch (cause) {
    throw new PartialWriteError(message, cause, itemId)
  }
}

function required(value: string | undefined, label: string) {
  if (!value?.trim()) throw new Error(`${label} is required.`)
  return value.trim()
}

// GitHub uses different scalar keys for organization fields and project fields.
type Encode = (value: string | number, issue: boolean) => Record<string, string | number | string[]>
const encoders = new Map<string, Encode>([
  ['TEXT', (value, issue) => ({[issue ? 'textValue' : 'text']: String(value)})],
  ['NUMBER', (value, issue) => ({[issue ? 'numberValue' : 'number']: fieldNumber(value)})],
  ['DATE', (value, issue) => ({[issue ? 'dateValue' : 'date']: fieldDate(value)})],
  ['SINGLE_SELECT', (value) => ({singleSelectOptionId: String(value)})],
  ['MULTI_SELECT', (value) => ({multiSelectOptionIds: String(value).split(',')})],
  ['ITERATION', (value) => ({iterationId: String(value)})],
])

function fieldValue(field: Field, value: string | number | null) {
  if (field.isIssueField && !field.issueFieldId)
    throw new Error(`${field.name} is unavailable. Check organization permissions.`)
  const encode = encoders.get(field.type)
  if (!encode) throw new Error(`${field.name} cannot be updated as a project field.`)
  return value === null || value === '' ? null : encode(value, !!field.issueFieldId)
}

type Content = Pick<Item, 'kind' | 'contentId' | 'permissions'>

function checkPermission(item: Content, permission: keyof ItemPermissions, action: string) {
  if (item.permissions?.[permission] === false)
    throw new Error(`You do not have permission to ${action} in this repository.`)
}

export async function setValue(
  projectId: string,
  itemId: string,
  field: Field,
  value: string | number | null,
  item?: Content,
) {
  const data = fieldValue(field, value)
  if (field.issueFieldId) {
    if (item?.kind !== 'Issue' || !item.contentId) throw new Error(`${field.name} can only be set on issues.`)
    checkPermission(item, 'fields', 'edit issue fields')
    const issueId = item.contentId
    const fieldId = field.issueFieldId
    if (data) {
      await mutate('setIssueFieldValue', {issueId, issueFields: [{fieldId, ...data}]})
    } else {
      const result = await mutate<{success: boolean}>('deleteIssueFieldValue', {issueId, fieldId}, 'success')
      if (!result.success) throw new Error(`GitHub could not clear ${field.name}.`)
    }
    return
  }
  const ids = {projectId, itemId, fieldId: field.id}
  if (data) await mutate('updateProjectV2ItemFieldValue', {...ids, value: data})
  else await mutate('clearProjectV2ItemFieldValue', ids)
}

type NewItem = {contentId?: string; title?: string; body?: string; repoId?: string; parentId?: string}
type CreatedItem = {id: string; content?: (Content & {canSetFields?: boolean | null}) | null}

function addContent(projectId: string, contentId: string) {
  return createNode<CreatedItem>(
    'addProjectV2ItemById',
    {projectId, contentId},
    'item',
    'id content { kind: __typename ... on Node { contentId: id } ... on Issue { canSetFields: viewerCanSetFields } }',
  )
}

async function createItem(projectId: string, {contentId, repoId, title, body, parentId}: NewItem) {
  if (contentId) return addContent(projectId, contentId)
  if (!repoId)
    return createNode<CreatedItem>('addProjectV2DraftIssue', {projectId, title, body}, 'projectItem', 'id', 'item')
  const issue = await createNode<{id: string; url: string}>(
    'createIssue',
    {repositoryId: repoId, title, body, parentIssueId: parentId},
    'issue',
    'id url',
  )
  const membership = addContent(projectId, issue.id)
  if (!issue.url) return membership
  return followUp(membership, `Created ${issue.url}. Check project membership before adding it again.`)
}

export async function addItem(
  projectId: string,
  input: NewItem,
  initial: {field: Field; value: string | number | null}[] = [],
): Promise<string> {
  const {contentId, repoId, title, parentId} = input
  if (!contentId) required(title, 'Title')
  if (parentId && (!repoId || contentId)) throw new Error('Choose a repository to create a new sub-issue.')
  for (const {field, value} of initial) {
    if (!contentId && !repoId && field.issueFieldId) throw new Error(`${field.name} can only be set on issues.`)
    fieldValue(field, value)
  }
  // An item must already exist in the project before assigning any field values.
  const {id, content} = await createItem(projectId, input)
  const target = content?.canSetFields === false ? {...content, permissions: {fields: false}} : content
  for (const {field, value} of initial) {
    await followUp(
      setValue(projectId, id, field, value, target ?? undefined),
      `Item added. Could not set ${field.name}. Refresh and edit the item.`,
      id,
    )
  }
  return id
}

function selectionChanges(original: string[], picked: string[]) {
  const before = new Set(original)
  const after = new Set(picked)
  return {added: picked.filter((id) => !before.has(id)), removed: original.filter((id) => !after.has(id))}
}

// Replay only the user's changes over a more recent selection.
export function mergeSelection(current: string[], original: string[], picked: string[]) {
  const {added, removed} = selectionChanges(original, picked)
  const result = new Set(current)
  for (const id of removed) result.delete(id)
  for (const id of added) result.add(id)
  return [...result]
}

async function editDraft(item: Item, patch: IssueEdit) {
  if (patch.labelIds || patch.state || patch.milestoneId !== undefined)
    throw new Error('Convert this draft to an issue first.')
  const input = {draftIssueId: item.contentId, ...patch}
  // Drafts replace the full list. Merge our changes against a fresh, complete list.
  if (input.assigneeIds) {
    type Assignees = {totalCount: number; nodes: ({id: string} | null)[]}
    const {node} = await graphql<{node: {assignees?: Assignees} | null}>(
      'query DraftAssignees($id: ID!) { node(id: $id) { ... on DraftIssue { assignees(first: 100) { totalCount nodes { id } } } } }',
      {id: item.contentId},
    )
    const current = node?.assignees?.nodes?.flatMap((a) => (a ? [a.id] : []))
    if (!current || current.length !== node?.assignees?.totalCount)
      throw new Error('Refresh to check draft assignees.')
    const original = item.assignees.map((a) => a.id)
    input.assigneeIds = mergeSelection(current, original, input.assigneeIds)
  }
  await mutate('updateProjectV2DraftIssue', input)
}

async function editSelection(item: Item, field: 'assignees' | 'labels', picked: string[]) {
  const id = item.contentId
  const original = item[field].map((a) => a.id)
  const {added, removed} = selectionChanges(original, picked)
  // A failed addition must not discard existing assignments.
  if (added.length) {
    if (field === 'assignees') await mutate('addAssigneesToAssignable', {assignableId: id, assigneeIds: added})
    else await mutate('addLabelsToLabelable', {labelableId: id, labelIds: added})
  }
  if (!removed.length) return
  const removal =
    field === 'assignees'
      ? mutate('removeAssigneesFromAssignable', {assignableId: id, assigneeIds: removed})
      : mutate('removeLabelsFromLabelable', {labelableId: id, labelIds: removed})
  if (added.length) await followUp(removal, 'Additions saved. Could not remove the previous selection.')
  else await removal
}

export async function editItem(item: Item, patch: IssueEdit) {
  const id = item.contentId
  if (!id || item.kind === 'Redacted') throw new Error('This item is unavailable.')
  if (patch.title !== undefined) required(patch.title, 'Title')
  if (item.kind !== 'Issue' && patch.issueTypeId !== undefined) throw new Error('Only issues have an issue type.')
  if (patch.title !== undefined || patch.body !== undefined) checkPermission(item, 'update', 'edit this item')
  if (patch.assigneeIds) checkPermission(item, 'assign', 'change assignees')
  if (patch.labelIds) checkPermission(item, 'label', 'change labels')
  if (patch.milestoneId !== undefined) checkPermission(item, 'milestone', 'set milestones')
  if (patch.issueTypeId !== undefined) checkPermission(item, 'type', 'set issue types')
  if (patch.state === 'OPEN') checkPermission(item, 'reopen', 'reopen this item')
  if (patch.state === 'CLOSED') checkPermission(item, 'close', 'close this item')
  if (item.kind === 'DraftIssue') return editDraft(item, patch)
  if (Object.keys(patch).length === 1) {
    if (patch.assigneeIds) return editSelection(item, 'assignees', patch.assigneeIds)
    if (patch.labelIds) return editSelection(item, 'labels', patch.labelIds)
  }
  if (item.kind === 'Issue') await mutate('updateIssue', {id, ...patch})
  else await mutate('updatePullRequest', {pullRequestId: id, ...patch})
}

export async function convertDraft(item: Item, repoId: string) {
  if (item.kind !== 'DraftIssue') throw new Error('Only drafts can be converted to issues.')
  await mutate('convertProjectV2DraftIssueItemToIssue', {itemId: item.id, repositoryId: repoId})
}

export async function comment(item: Item, body: string) {
  if (item.kind !== 'Issue' && item.kind !== 'PullRequest')
    throw new Error('Choose an issue or pull request to comment on.')
  required(body, 'Comment')
  await mutate('addComment', {subjectId: item.contentId, body})
}

function relationship(parent: Item, childId: string) {
  if (parent.kind !== 'Issue' || childId === parent.contentId) throw new Error('Choose two different issues.')
  checkPermission(parent, 'metadata', 'manage sub-issues')
  return {issueId: parent.contentId, subIssueId: childId}
}

export async function addSubIssue(parent: Item, childId: string) {
  await mutate('addSubIssue', relationship(parent, childId))
}

export async function removeSubIssue(parent: Item, childId: string) {
  await mutate('removeSubIssue', relationship(parent, childId))
}

export async function changeItem(projectId: string, itemId: string, action: 'archive' | 'restore' | 'remove') {
  const names = {archive: 'archiveProjectV2Item', restore: 'unarchiveProjectV2Item', remove: 'deleteProjectV2Item'}
  await mutate(names[action], {projectId, itemId})
}

export async function moveItem(projectId: string, itemId: string, afterId: string | null) {
  await mutate('updateProjectV2ItemPosition', {projectId, itemId, afterId})
}

export async function editProject(projectId: string, patch: SummaryEdit) {
  if (patch.title !== undefined) required(patch.title, 'Title')
  await mutate('updateProjectV2', {projectId, ...patch})
}

export async function setTemplate(projectId: string, enabled: boolean) {
  await mutate(enabled ? 'markProjectV2AsTemplate' : 'unmarkProjectV2AsTemplate', {projectId})
}

export async function deleteProject(projectId: string) {
  await mutate('deleteProjectV2', {projectId})
}

type StatusInput = {body: string; status: string; startDate?: string; targetDate?: string}
function statusValues(input: StatusInput) {
  const {status, body, startDate, targetDate} = input
  if (startDate && targetDate && startDate > targetDate) throw new Error('Target date cannot precede start date.')
  return {status: status || null, body, startDate: startDate || null, targetDate: targetDate || null}
}

export async function addStatus(projectId: string, input: StatusInput) {
  await mutate('createProjectV2StatusUpdate', {projectId, ...statusValues(input)})
}

export async function updateStatus(id: string, input: StatusInput) {
  await mutate('updateProjectV2StatusUpdate', {statusUpdateId: id, ...statusValues(input)})
}

export async function deleteStatus(id: string) {
  await mutate('deleteProjectV2StatusUpdate', {statusUpdateId: id})
}

export async function linkRepository(projectId: string, repoId: string, linked: boolean) {
  await mutate(linked ? 'linkProjectV2ToRepository' : 'unlinkProjectV2FromRepository', {
    projectId,
    repositoryId: repoId,
  })
}

export async function newProject(
  owner: string,
  user: boolean,
  title: string,
  copyId?: string,
  template = false,
): Promise<Target> {
  if (template && user) throw new Error('Project templates require an organization owner.')
  const login = required(owner, 'Owner')
  const name = required(title, 'Title')
  const data = await graphql<{owner: {id: string} | null}>(
    `query ProjectOwner($login: String!) { owner: ${user ? 'user' : 'organization'}(login: $login) { id } }`,
    {login},
  )
  if (!data.owner) throw new Error(`GitHub could not find ${login}.`)
  const input = {ownerId: data.owner.id, title: name, projectId: copyId || undefined}
  const project = await createNode<{id: string; number: number; url: string}>(
    copyId ? 'copyProjectV2' : 'createProjectV2',
    input,
    'projectV2',
    'id number url',
    'project',
  )
  if (template)
    await followUp(setTemplate(project.id, true), `Created ${project.url}. Could not mark it as a template.`)
  return {owner: login, user, number: project.number}
}

function viewInput(view: View, fields: Field[], previous?: View) {
  const changes: Record<string, unknown> = {}
  if (view.name !== previous?.name) changes.name = required(view.name, 'View name')
  if (view.layout !== previous?.layout) changes.layout = view.layout
  const ids = new Map(fields.map((field) => [field.name, field.id]))
  const visible = (v: View) => v.fields.filter((name) => !ids.get(name)?.startsWith('virtual-'))
  const names = visible(view)
  if (names.length && (!previous || JSON.stringify(names) !== JSON.stringify(visible(previous)))) {
    const visibleFieldIds = names.map((name) => {
      const id = ids.get(name)
      if (!id) throw new Error(`Refresh the project to resolve ${name}.`)
      return id
    })
    changes.configuration = {visibleFieldIds}
  }
  return changes
}

export async function createView(projectId: string, view: View, fields: Field[]) {
  const created = await createNode<Pick<View, 'id' | 'number'>>(
    'createProjectV2View',
    {projectId, ...viewInput(view, fields)},
    'projectV2View',
    'id number',
    'view',
  )
  // GitHub only accepts the filter during an update.
  if (view.filter)
    await followUp(
      mutate('updateProjectV2View', {viewId: created.id, filter: view.filter}),
      `Created “${view.name}”. Could not apply the filter.`,
    )
  return created
}

export async function updateView(view: View, fields: Field[], previous?: View) {
  const changes = viewInput(view, fields, previous)
  if (view.filter !== previous?.filter) changes.filter = view.filter
  if (Object.keys(changes).length) await mutate('updateProjectV2View', {viewId: view.id, ...changes})
}

export async function deleteView(viewId: string) {
  await mutate('deleteProjectV2View', {viewId})
}

function fieldOptions(field: NewField, keepIds: boolean, defaultDuration?: number) {
  if (!['SINGLE_SELECT', 'MULTI_SELECT', 'ITERATION'].includes(field.type)) return {}
  if (!field.options?.length) throw new Error('Add at least one option or iteration.')
  if (field.type === 'ITERATION') {
    const iterations = field.options
      .map(({id, name, startDate, duration}) => {
        if (!startDate || !duration || duration < 1 || !Number.isInteger(duration)) {
          throw new Error('Each iteration needs a start date and duration in days.')
        }
        return {id: (keepIds && id) || undefined, title: required(name, 'Iteration title'), startDate, duration}
      })
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
    const {startDate, duration} = iterations[0]!
    return {iterationConfiguration: {startDate, duration: defaultDuration ?? duration, iterations}}
  }
  const options = field.options.map(({id, name, color, description}) => ({
    id: (keepIds && id) || undefined,
    name: required(name, 'Option name'),
    color: color || 'GRAY',
    description: description ?? '',
  }))
  return field.type === 'SINGLE_SELECT' ? {singleSelectOptions: options} : {multiSelectOptions: options}
}

async function createField(name: string, input: object) {
  return toField(await createNode<RawField>(name, input, 'projectV2Field', fieldFragment, 'field'))
}

export function addIssueField(projectId: string, issueFieldId: string): Promise<Field> {
  return createField('createProjectV2IssueField', {projectId, issueFieldId})
}

export async function newField(projectId: string, input: NewField): Promise<Field> {
  return createField('createProjectV2Field', {
    projectId,
    dataType: input.type,
    name: required(input.name, 'Field name'),
    ...fieldOptions(input, false),
  })
}

export async function updateField(field: Field, previous?: Field) {
  if (field.issueFieldId || field.isIssueField) throw new Error('Manage issue fields in organization settings.')
  const name = required(field.name, 'Field name')
  let defaultDuration: number | undefined
  if (field.options) {
    // Options replace the entire list. Refuse to overwrite someone else's changes
    // or to clear values by silently losing existing option IDs.
    const {node} = await graphql<{node: RawField | null}>(
      `query CheckField($id: ID!) { node(id: $id) { ${fieldFragment} } }`,
      {id: field.id},
    )
    if (!node?.id || node.isIssueField) throw new Error('This project field is unavailable.')
    defaultDuration = node.configuration?.duration
    const current = toField(node)
    const original = previous ?? field
    const snapshot = (f: Field) => (f.options?.length ? JSON.stringify(fieldOptions(f, true)) : '')
    const stale =
      previous &&
      (previous.id !== current.id || previous.name !== current.name || snapshot(previous) !== snapshot(current))
    const lost = current.options?.some((o) => !original.options?.some((option) => option.id === o.id))
    if (stale || lost) throw new Error('This field changed on GitHub. Refresh before editing its options.')
  }
  await mutate('updateProjectV2Field', {
    fieldId: field.id,
    name,
    ...(field.options && fieldOptions(field, true, defaultDuration)),
  })
}

export async function deleteField(fieldId: string) {
  await mutate('deleteProjectV2Field', {fieldId})
}
