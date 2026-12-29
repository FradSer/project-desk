import {graphql} from './bridge'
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
    message: string,
    cause: unknown,
    readonly itemId?: string,
  ) {
    super(`${message} ${cause instanceof Error ? cause.message : String(cause)}`, {cause})
  }
}

// The creation payload and its object are both nullable in GitHub's schema.
function confirmCreated(value: {id: string} | null, kind: string): asserts value is {id: string} {
  if (!value?.id)
    throw new PartialWriteError(`GitHub did not return the ${kind} ID.`, 'Refresh before trying again.')
}

function required(value: string | undefined, label: string) {
  if (!value?.trim()) throw new Error(`${label} is required.`)
  return value.trim()
}

function fieldValue(field: Field, value: string | number | null) {
  if (field.isIssueField && !field.issueFieldId)
    throw new Error(`${field.name} is unavailable. Check organization permissions.`)
  const issue = !!field.issueFieldId
  const clear = value === null || value === ''
  switch (field.type) {
    case 'TEXT':
      return clear ? null : issue ? {textValue: String(value)} : {text: String(value)}
    case 'NUMBER': {
      if (clear) return null
      const number = Number(value)
      if (!String(value).trim() || !Number.isFinite(number)) throw new Error('Enter a valid number.')
      return issue ? {numberValue: number} : {number}
    }
    case 'DATE': {
      if (clear) return null
      const date = String(value)
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0, 10) !== date
      )
        throw new Error('Enter a date in YYYY-MM-DD format.')
      return issue ? {dateValue: date} : {date}
    }
    case 'SINGLE_SELECT':
      return clear ? null : {singleSelectOptionId: String(value)}
    case 'MULTI_SELECT':
      return clear ? null : {multiSelectOptionIds: String(value).split(',')}
    case 'ITERATION':
      return clear ? null : {iterationId: String(value)}
    default:
      throw new Error(`${field.name} cannot be updated as a project field.`)
  }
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

export async function addItem(
  projectId: string,
  input: NewItem,
  initial: {field: Field; value: string | number | null}[] = [],
): Promise<string> {
  let {contentId} = input
  const {repoId, title, body, parentId} = input
  if (!contentId) required(title, 'Title')
  if (parentId && (!repoId || contentId)) throw new Error('Choose a repository to create a new sub-issue.')
  for (const {field, value} of initial) {
    if (!contentId && !repoId && field.issueFieldId) throw new Error(`${field.name} can only be set on issues.`)
    fieldValue(field, value)
  }
  let createdURL: string | undefined
  if (!contentId && repoId) {
    const {issue} = await mutate<{issue: {id: string; url: string} | null}>(
      'createIssue',
      {repositoryId: repoId, title, body, parentIssueId: parentId},
      'issue { id url }',
    )
    confirmCreated(issue, 'issue')
    contentId = issue.id
    createdURL = issue.url
  }
  let item: CreatedItem
  if (contentId) {
    try {
      const added = await mutate<{item: CreatedItem | null}>(
        'addProjectV2ItemById',
        {projectId, contentId},
        'item { id content { kind: __typename ... on Node { contentId: id } ... on Issue { canSetFields: viewerCanSetFields } } }',
      )
      confirmCreated(added.item, 'item')
      item = added.item
    } catch (error) {
      if (createdURL)
        throw new PartialWriteError(
          `Created ${createdURL}. Check project membership before adding it again.`,
          error,
        )
      throw error
    }
  } else {
    const draft = await mutate<{projectItem: CreatedItem | null}>(
      'addProjectV2DraftIssue',
      {projectId, title, body},
      'projectItem { id }',
    )
    confirmCreated(draft.projectItem, 'item')
    item = draft.projectItem
  }
  // An item must already exist in the project before assigning any field values.
  const content = item.content ?? undefined
  if (content?.canSetFields === false) content.permissions = {fields: false}
  for (const {field, value} of initial) {
    try {
      await setValue(projectId, item.id, field, value, content)
    } catch (error) {
      throw new PartialWriteError(
        `Item added. Could not set ${field.name}. Refresh and edit the item.`,
        error,
        item.id,
      )
    }
  }
  return item.id
}

// Replay only the user's changes over a more recent selection.
export function mergeSelection(current: string[], original: string[], picked: string[]) {
  const result = new Set(current)
  for (const id of original) if (!picked.includes(id)) result.delete(id)
  for (const id of picked) if (!original.includes(id)) result.add(id)
  return [...result]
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
  if (item.kind === 'DraftIssue') {
    if (patch.labelIds || patch.state || patch.milestoneId !== undefined)
      throw new Error('Convert this draft to an issue first.')
    // Drafts do not implement Assignable. Their mutation replaces all assignees.
    if (patch.assigneeIds) {
      type Assignees = {totalCount: number; nodes: ({id: string} | null)[]}
      const {node} = await graphql<{node: {assignees?: Assignees} | null}>(
        'query DraftAssignees($id: ID!) { node(id: $id) { ... on DraftIssue { assignees(first: 100) { totalCount nodes { id } } } } }',
        {id},
      )
      const current = node?.assignees?.nodes?.flatMap((a) => (a ? [a.id] : []))
      if (!current || current.length !== node?.assignees?.totalCount)
        throw new Error('Refresh to check draft assignees.')
      patch = {
        ...patch,
        assigneeIds: mergeSelection(
          current,
          item.assignees.map((a) => a.id),
          patch.assigneeIds,
        ),
      }
    }
    await mutate('updateProjectV2DraftIssue', {draftIssueId: id, ...patch})
    return
  }
  // Add before removing, so a failed addition cannot discard an existing assignment.
  if (Object.keys(patch).length === 1 && (patch.assigneeIds || patch.labelIds)) {
    const next = patch.assigneeIds ?? patch.labelIds ?? []
    const current = (patch.assigneeIds ? item.assignees : item.labels).map((a) => a.id)
    const added = next.filter((key) => !current.includes(key))
    const removed = current.filter((key) => !next.includes(key))
    if (added.length) {
      if (patch.assigneeIds) await mutate('addAssigneesToAssignable', {assignableId: id, assigneeIds: added})
      else await mutate('addLabelsToLabelable', {labelableId: id, labelIds: added})
    }
    if (removed.length)
      try {
        if (patch.assigneeIds)
          await mutate('removeAssigneesFromAssignable', {assignableId: id, assigneeIds: removed})
        else await mutate('removeLabelsFromLabelable', {labelableId: id, labelIds: removed})
      } catch (error) {
        if (added.length)
          throw new PartialWriteError('Additions saved. Could not remove the previous selection.', error)
        throw error
      }
    return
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
  const {projectV2} = await mutate<{projectV2: {id: string; number: number; url: string} | null}>(
    copyId ? 'copyProjectV2' : 'createProjectV2',
    input,
    'projectV2 { id number url }',
  )
  confirmCreated(projectV2, 'project')
  if (template) {
    try {
      await setTemplate(projectV2.id, true)
    } catch (error) {
      throw new PartialWriteError(`Created ${projectV2.url}. Could not mark it as a template.`, error)
    }
  }
  return {owner: login, user, number: projectV2.number}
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
  const {projectV2View} = await mutate<{projectV2View: {id: string; number: number} | null}>(
    'createProjectV2View',
    {projectId, ...viewInput(view, fields)},
    'projectV2View { id number }',
  )
  confirmCreated(projectV2View, 'view')
  // GitHub only accepts the filter during an update.
  if (view.filter) {
    try {
      await mutate('updateProjectV2View', {viewId: projectV2View.id, filter: view.filter})
    } catch (error) {
      throw new PartialWriteError(`Created “${view.name}”. Could not apply the filter.`, error)
    }
  }
  return projectV2View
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

export async function addIssueField(projectId: string, issueFieldId: string): Promise<Field> {
  const {projectV2Field} = await mutate<{projectV2Field: RawField | null}>(
    'createProjectV2IssueField',
    {projectId, issueFieldId},
    `projectV2Field { ${fieldFragment} }`,
  )
  confirmCreated(projectV2Field, 'field')
  return toField(projectV2Field)
}

export async function newField(projectId: string, input: NewField): Promise<Field> {
  const {projectV2Field} = await mutate<{projectV2Field: RawField | null}>(
    'createProjectV2Field',
    {
      projectId,
      dataType: input.type,
      name: required(input.name, 'Field name'),
      ...fieldOptions(input, false),
    },
    `projectV2Field { ${fieldFragment} }`,
  )
  confirmCreated(projectV2Field, 'field')
  return toField(projectV2Field)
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
