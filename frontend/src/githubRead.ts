import {graphql} from './bridge'
import type {
  Actor,
  Choices,
  Comment,
  Extra,
  Field,
  Item,
  ItemPermissions,
  Link,
  Option,
  Project,
  ProjectSummary,
  Repo,
  StatusUpdate,
  Target,
  View,
  Workflow,
} from './model'

type Page<T> = {
  nodes: (T | null)[] | null
  pageInfo: {hasNextPage: boolean; endCursor: string | null}
}
type Selection = (after?: boolean) => string

// Only static schema names and selections go into documents. IDs, searches and cursors are variables.
function connection(field: string, selection: string, args = '', size = 100): Selection {
  return (after = false) => `${field}(first: ${size} ${args} ${after ? 'after: $after' : ''}) {
    pageInfo { hasNextPage endCursor }
    nodes { ${selection} }
  }`
}

async function paginate<T>(
  first: Page<T> | null | undefined,
  read: (after: string | null) => Promise<Page<T> | null>,
) {
  const values: T[] = []
  const seen = new Set<string>()
  let page = first === undefined ? await read(null) : first
  while (page) {
    for (const value of page.nodes ?? []) if (value != null) values.push(value)
    if (!page.pageInfo.hasNextPage) break
    const cursor = page.pageInfo.endCursor
    if (!cursor || seen.has(cursor))
      throw new Error('GitHub did not return a new page cursor. Refresh to try again.')
    seen.add(cursor)
    page = await read(cursor)
    if (!page) throw new Error('GitHub did not return the next page. Refresh to try again.')
  }
  return values
}

// A connection can arrive with its parent. Read further pages from the parent node alone.
function collect<T>(type: string, id: string, select: Selection, first?: Page<T> | null): Promise<T[]> {
  return paginate(first, async (after) => {
    const result = await graphql<{node: {page: Page<T> | null} | null}>(
      `
      query Read${type}($id: ID!, $after: String) {
        node(id: $id) { ... on ${type} { page: ${select(true)} } }
      }`,
      {id, after},
    )
    if (!result.node) throw new Error(`${type} is no longer accessible. Refresh to try again.`)
    return result.node.page
  })
}

const actor = 'id login avatarUrl(size: 64)'
const repository = 'id nameWithOwner isPrivate'
const summary = 'id number title url closed public template updatedAt'
const projects = connection('projectsV2', summary, 'orderBy: {field: UPDATED_AT, direction: DESC}')
type Summary = Omit<ProjectSummary, 'owner' | 'user'>
type Owner = {id: string; login: string; projectsV2: Page<Summary>}

export async function listProjects(owner: string, user: boolean): Promise<ProjectSummary[]> {
  const {account} = await graphql<{account: Owner | null}>(
    `
    query ListProjects($owner: String!) {
      account: ${user ? 'user' : 'organization'}(login: $owner) { id login ${projects()} }
    }`,
    {owner},
  )
  if (!account) throw new Error(`No accessible ${user ? 'user' : 'organization'} named ${owner}.`)
  const rows = await collect(user ? 'User' : 'Organization', account.id, projects, account.projectsV2)
  return rows.map((row) => ({...row, owner: account.login, user}))
}

export type RawField = Field & {
  issueField?: {id: string; options?: Option[]} | null
  multiSelectOptions?: Option[]
  configuration?: {duration: number; iterations: Option[]; completedIterations: Option[]}
}
const option = 'id name color description'
const iteration = 'id name: title startDate duration'
export const fieldFragment = `
  ... on ProjectV2FieldCommon { id name type: dataType isIssueField }
  ... on ProjectV2Field { issueField { ... on Node { id } } }
  ... on ProjectV2SingleSelectField {
    options { ${option} }
    issueField { ... on IssueFieldSingleSelect { id options { ${option} } } }
  }
  ... on ProjectV2MultiSelectField {
    multiSelectOptions { ${option} }
    issueField { ... on IssueFieldMultiSelect { id options { ${option} } } }
  }
  ... on ProjectV2IterationField { configuration {
    duration
    iterations { ${iteration} }
    completedIterations { ${iteration} }
  } }
`
const fieldSelection = connection('fields', fieldFragment)

export function toField({
  id,
  name,
  type,
  isIssueField,
  issueField,
  configuration,
  options,
  multiSelectOptions,
}: RawField): Field {
  return {
    id,
    name,
    type,
    isIssueField,
    issueFieldId: issueField?.id,
    options: configuration
      ? [...configuration.iterations, ...configuration.completedIterations]
      : (issueField?.options ?? options ?? multiSelectOptions),
  }
}

const issueFields = connection(
  'issueFields',
  `
  ... on Node { id }
  ... on IssueFieldCommon { name type: dataType }
  ... on IssueFieldSingleSelect { options { ${option} } }
  ... on IssueFieldMultiSelect { options { ${option} } }
`,
)

export async function listIssueFields(owner: string, user = false): Promise<Field[]> {
  const {account} = await graphql<{account: {id: string; issueFields: Page<Field> | null} | null}>(
    `
    query IssueFields($owner: String!) {
      account: ${user ? 'user' : 'organization'}(login: $owner) { id ${issueFields()} }
    }`,
    {owner},
  )
  if (!account) throw new Error(`Cannot access ${owner}.`)
  const fields = await collect(user ? 'User' : 'Organization', account.id, issueFields, account.issueFields)
  return fields.map((field) => ({...field, isIssueField: true, issueFieldId: field.id}))
}

type Named = {name: string}
type Configuration = {visibleFields: Page<Named>}
type RawView = Pick<View, 'id' | 'number' | 'name' | 'layout'> & {
  filter: string | null
  configuration: Configuration
  groupByFields: Page<Named> | null
  verticalGroupByFields: Page<Named> | null
  sortByFields: Page<{field: Named; direction: 'ASC' | 'DESC'}> | null
}
const named = '... on ProjectV2FieldCommon { name }'
const visible = connection('visibleFields', named)
const groups = connection('groupByFields', named, '', 1)
const columns = connection('verticalGroupByFields', named, '', 1)
const sorts = connection('sortByFields', `direction field { ${named} }`, '', 10)
const views = connection(
  'views',
  `
  id name number layout filter
  configuration { ${visible()} }
  ${groups()} ${columns()} ${sorts()}
`,
  'orderBy: {field: POSITION, direction: ASC}',
)

async function toView(view: RawView): Promise<View> {
  const {id, number, name, layout, filter} = view
  // view.fields is ordered by project field position. The configuration preserves visible column order.
  const fields = await paginate(view.configuration.visibleFields, async (after) => {
    const {node} = await graphql<{node: {configuration: Configuration} | null}>(
      `
      query VisibleFields($id: ID!, $after: String) {
        node(id: $id) { ... on ProjectV2View { configuration { ${visible(true)} } } }
      }`,
      {id, after},
    )
    if (!node) throw new Error('This view no longer exists. Refresh the project.')
    return node.configuration.visibleFields
  })
  const sort = await collect('ProjectV2View', id, sorts, view.sortByFields)
  return {
    id,
    number,
    name,
    layout,
    filter: filter ?? '',
    fields: fields.map((f) => f.name),
    group: view.groupByFields?.nodes?.[0]?.name,
    column: view.verticalGroupByFields?.nodes?.[0]?.name,
    sort: sort.map((s) => ({field: s.field.name, direction: s.direction})),
  }
}

const fieldId = 'field { ... on ProjectV2FieldCommon { id } }'
const fieldValues = connection(
  'fieldValues',
  `
  ... on ProjectV2ItemFieldValueCommon { ${fieldId} }
  ... on ProjectV2ItemFieldTextValue { text }
  ... on ProjectV2ItemFieldDateValue { date }
  ... on ProjectV2ItemFieldNumberValue { number }
  ... on ProjectV2ItemFieldIterationValue { iterationId }
  ... on ProjectV2ItemFieldSingleSelectValue { optionId name }
  ... on ProjectV2ItemFieldMultiSelectValue { options { id name } }
  ... on ProjectV2ItemIssueFieldValue {
    ${fieldId}
    issueFieldValue {
      ... on IssueFieldTextValue { text: value }
      ... on IssueFieldDateValue { date: value }
      ... on IssueFieldNumberValue { number: value }
      ... on IssueFieldSingleSelectValue { optionId name }
      ... on IssueFieldMultiSelectValue { options { id name } }
    }
  }
`,
)
type Scalar = {
  text?: string
  date?: string
  number?: number
  iterationId?: string
  optionId?: string
  name?: string
  options?: Option[]
}
type RawValue = Scalar & {field?: {id: string}; issueFieldValue?: Scalar | null}

function toValues(entries: RawValue[], fields: Map<string, Field>): Item['values'] {
  const values: Item['values'] = {}
  for (const entry of entries) {
    if (!entry.field) continue
    const {id} = entry.field
    const v = entry.issueFieldValue ?? entry
    // Issue field options can have different IDs in the project wrapper and the owning organization.
    const options = fields.get(id)?.options
    const optionId = (key?: string, name?: string) =>
      options?.find((o) => o.id === key)?.id ?? options?.find((o) => o.name === name)?.id ?? key
    const value =
      v.number ??
      v.text ??
      v.date ??
      v.iterationId ??
      optionId(v.optionId, v.name) ??
      v.options?.map((o) => optionId(o.id, o.name)).join(',')
    if (value != null && value !== '') values[id] = value
  }
  return values
}

const link = 'id number title url state'
const assignees = connection('assignees', actor)
const labels = connection('labels', 'id name color description')
const milestone = 'id name: title'
const issueType = 'id name color'
const linked = connection('closedByPullRequestsReferences', link, 'includeClosedPrs: true')
const reviews = connection(
  'reviewRequests',
  `requestedReviewer {
  ... on User { login } ... on Bot { login } ... on Mannequin { login }
  ... on Team { slug } ... on EnterpriseTeam { slug }
}`,
)
const issueOrPull = `
  id number title body url createdAt updatedAt closedAt author { login }
  assign: viewerCanAssign close: viewerCanClose label: viewerCanLabel reopen: viewerCanReopen update: viewerCanUpdate
  repo: repository { ${repository} } milestone { ${milestone} }
  ${assignees()} ${labels()}
`
const items = connection(
  'items',
  `
  id archived: isArchived createdAt updatedAt ${fieldValues()}
  content {
    kind: __typename
    ... on Issue {
      ${issueOrPull} issueState: state stateReason(enableDuplicate: true)
      fields: viewerCanSetFields milestoneAllowed: viewerCanSetMilestone type: viewerCanType metadata: viewerCanUpdateMetadata
      issueType { ${issueType} } parent { ${link} }
      progress: subIssuesSummary { completed total } ${linked()}
    }
    ... on PullRequest { ${issueOrPull} prState: state isDraft ${reviews()} }
    ... on DraftIssue { id title body createdAt updatedAt author: creator { login } ${assignees()} }
  }
`,
  'archivedStates: [NOT_ARCHIVED, ARCHIVED]',
  50,
)

type Reviewer = {requestedReviewer: {login?: string; slug?: string} | null}
type Content = Pick<
  Item,
  | 'kind'
  | 'id'
  | 'title'
  | 'body'
  | 'number'
  | 'url'
  | 'createdAt'
  | 'updatedAt'
  | 'closedAt'
  | 'repo'
  | 'stateReason'
  | 'isDraft'
  | 'milestone'
  | 'issueType'
  | 'progress'
  | 'parent'
> &
  Pick<ItemPermissions, 'assign' | 'close' | 'label' | 'reopen' | 'update'> & {
    fields?: boolean | null
    milestoneAllowed?: boolean
    type?: boolean | null
    metadata?: boolean | null
    issueState?: string
    prState?: string
    author?: {login: string} | null
    assignees: Page<Actor>
    labels?: Page<Option> | null
    closedByPullRequestsReferences?: Page<Link> | null
    reviewRequests?: Page<Reviewer> | null
  }
type Row = Pick<Item, 'id' | 'archived' | 'createdAt' | 'updatedAt'> & {
  content: Content | null
  fieldValues: Page<RawValue>
}

async function toItem(row: Row, fields: Map<string, Field>): Promise<Item> {
  const c = row.content
  const base = {id: row.id, archived: row.archived, createdAt: row.createdAt, updatedAt: row.updatedAt}
  if (!c)
    return {
      ...base,
      contentId: '',
      kind: 'Redacted',
      title: 'Restricted item',
      body: '',
      state: '',
      assignees: [],
      labels: [],
      linked: [],
      values: {},
    }
  const entries = await collect('ProjectV2Item', row.id, fieldValues, row.fieldValues)
  const reviewers = await collect(c.kind, c.id, reviews, c.reviewRequests ?? null)
  return {
    ...base,
    contentId: c.id,
    kind: c.kind,
    title: c.title,
    body: c.body,
    permissions:
      c.kind === 'DraftIssue'
        ? undefined
        : {
            assign: c.assign,
            close: c.close,
            label: c.label,
            reopen: c.reopen,
            update: c.update,
            fields: c.fields ?? undefined,
            milestone: c.milestoneAllowed,
            type: c.type ?? undefined,
            metadata: c.metadata ?? undefined,
          },
    number: c.number,
    url: c.url,
    repo: c.repo,
    author: c.author?.login,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
    closedAt: c.closedAt ?? undefined,
    state: c.issueState ?? c.prState ?? 'OPEN',
    stateReason: c.stateReason ?? undefined,
    isDraft: c.isDraft,
    milestone: c.milestone ?? undefined,
    issueType: c.issueType ?? undefined,
    parent: c.parent ?? undefined,
    progress: c.progress,
    assignees: await collect(c.kind, c.id, assignees, c.assignees),
    labels: await collect(c.kind, c.id, labels, c.labels ?? null),
    linked: await collect(c.kind, c.id, linked, c.closedByPullRequestsReferences ?? null),
    reviewers: reviewers.flatMap((r) => r.requestedReviewer?.login ?? r.requestedReviewer?.slug ?? []),
    values: toValues(entries, fields),
  }
}

const repositories = connection('repositories', repository)
const updates = connection(
  'statusUpdates',
  'id body createdAt status creator { login } startDate targetDate',
  'orderBy: {field: CREATED_AT, direction: DESC}',
)
const workflows = connection('workflows', 'id name number enabled fullDatabaseId createdAt updatedAt')
type Update = Omit<StatusUpdate, 'author'> & {creator: {login: string} | null}
type Metadata = Summary & {
  canUpdate: boolean
  canClose: boolean
  canReopen: boolean
  shortDescription: string | null
  readme: string | null
  fields: Page<RawField>
  views: Page<RawView>
  repositories: Page<Repo>
  statusUpdates: Page<Update>
}

export async function loadProject({owner, user, number}: Target): Promise<Project> {
  const {account, viewer} = await graphql<{
    viewer: Actor
    account: {login: string; project: Metadata | null} | null
  }>(
    `
    query LoadProject($owner: String!, $number: Int!) {
      viewer { ${actor} }
      account: ${user ? 'user' : 'organization'}(login: $owner) {
        login
        project: projectV2(number: $number) {
          ${summary} canUpdate: viewerCanUpdate canClose: viewerCanClose canReopen: viewerCanReopen shortDescription readme
          ${fieldSelection()} ${views()} ${repositories()} ${updates()}
        }
      }
    }`,
    {owner, number},
  )
  if (!account?.project)
    throw new Error(`Cannot access ${owner} project #${number}. Check the project URL and GitHub permissions.`)
  const project = account.project
  const {id} = project
  const warnings: string[] = []
  const [rawFields, rawViews, repos, statuses, rows, workflowList] = await Promise.all([
    collect('ProjectV2', id, fieldSelection, project.fields),
    collect('ProjectV2', id, views, project.views),
    collect('ProjectV2', id, repositories, project.repositories),
    collect('ProjectV2', id, updates, project.statusUpdates),
    collect<Row>('ProjectV2', id, items),
    // GitHub can deny workflow access even when project items are readable.
    collect<Workflow>('ProjectV2', id, workflows).catch(() => {
      warnings.push('Could not load project workflows. Check your access on GitHub.')
      return []
    }),
  ])
  const fields = rawFields.map(toField)
  const byId = new Map(fields.map((f) => [f.id, f]))
  const allItems: Item[] = []
  for (const row of rows) allItems.push(await toItem(row, byId))
  return {
    id,
    owner: account.login,
    user,
    number: project.number,
    title: project.title,
    url: project.url,
    public: project.public,
    closed: project.closed,
    template: project.template,
    updatedAt: project.updatedAt,
    viewer,
    canUpdate: project.canUpdate,
    canClose: project.canClose,
    canReopen: project.canReopen,
    shortDescription: project.shortDescription ?? '',
    readme: project.readme ?? '',
    fields,
    views: await Promise.all(rawViews.map(toView)),
    repositories: repos,
    items: allItems,
    statusUpdates: statuses.map(({creator, body, status, startDate, targetDate, ...rest}) => ({
      ...rest,
      author: creator?.login,
      body: body ?? '',
      status: status ?? '',
      startDate: startDate ?? undefined,
      targetDate: targetDate ?? undefined,
    })),
    workflows: workflowList,
    warnings,
  }
}

const assignable = connection('assignableUsers', actor)
const milestones = connection('milestones', milestone, 'states: [OPEN]')
const types = connection('issueTypes', `${issueType} isEnabled`)
type RepositoryOptions = {
  assignableUsers: Page<Actor>
  labels: Page<Option> | null
  milestones: Page<Option> | null
  issueTypes: Page<Option & {isEnabled: boolean}> | null
}

export async function choices(repo: Repo): Promise<Choices> {
  const {node} = await graphql<{node: RepositoryOptions | null}>(
    `
    query Choices($id: ID!) { node(id: $id) { ... on Repository {
      ${assignable()} ${labels()} ${milestones()} ${types()}
    } } }`,
    {id: repo.id},
  )
  if (!node) throw new Error(`Cannot access ${repo.nameWithOwner}.`)
  const [users, tags, targets, issueTypes] = await Promise.all([
    collect('Repository', repo.id, assignable, node.assignableUsers),
    collect('Repository', repo.id, labels, node.labels),
    collect('Repository', repo.id, milestones, node.milestones),
    collect('Repository', repo.id, types, node.issueTypes),
  ])
  return {assignees: users, labels: tags, milestones: targets, issueTypes: issueTypes.filter((t) => t.isEnabled)}
}

const comments = connection('comments', 'id body createdAt url author { login avatarUrl(size: 64) }')
const children = connection('subIssues', link)
type RawComment = Omit<Comment, 'author'> & {author: {login: string; avatarUrl: string} | null}

export async function extras(item: Item): Promise<Extra> {
  if (item.kind !== 'Issue' && item.kind !== 'PullRequest') return {comments: [], children: []}
  const {node} = await graphql<{node: {comments: Page<RawComment>; subIssues?: Page<Link>} | null}>(
    `
    query ItemDetails($id: ID!) { node(id: $id) { ... on ${item.kind} {
      ${comments()} ${item.kind === 'Issue' ? children() : ''}
    } } }`,
    {id: item.contentId},
  )
  if (!node) throw new Error('This item is no longer accessible.')
  const replies = await collect(item.kind, item.contentId, comments, node.comments)
  return {
    comments: replies.map(({author, ...reply}) => ({
      ...reply,
      author: author?.login ?? 'ghost',
      avatarUrl: author?.avatarUrl,
    })),
    children: await collect(item.kind, item.contentId, children, node.subIssues ?? null),
  }
}

type Match = Link & {repo: Repo; kind: 'Issue' | 'PullRequest'}
type SearchNode = Omit<Match, 'state'> & {issueState?: string; prState?: string}
const hit = 'id number title url repo: repository { id nameWithOwner isPrivate }'
const match = `kind: __typename
  ... on Issue { ${hit} issueState: state }
  ... on PullRequest { ${hit} prState: state }`

export async function searchItems(query: string): Promise<Match[]> {
  const input = query.trim()
  if (!input) return []
  const ref = input.match(
    /^(?:https:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+)(?:#|\/(?:issues|pull)\/)(\d+)(?:[/?#].*)?$/i,
  )
  let hits: (SearchNode | null)[]
  if (ref) {
    const [, owner, name, number] = ref
    const data = await graphql<{repository: {issueOrPullRequest: SearchNode | null} | null}>(
      `
      query LookupItem($owner: String!, $name: String!, $number: Int!) {
        repository(owner: $owner, name: $name) { issueOrPullRequest(number: $number) { ${match} } }
      }`,
      {owner, name, number: Number(number)},
    )
    hits = [data.repository?.issueOrPullRequest ?? null]
  } else {
    // This is a suggestion list, limited by design. A pasted URL always uses exact lookup.
    const data = await graphql<{search: {nodes: (SearchNode | null)[] | null}}>(
      `
      query SearchItems($query: String!) {
        search(type: ISSUE, query: $query, first: 30) { nodes { ${match} } }
      }`,
      {query: input},
    )
    hits = data.search.nodes ?? []
  }
  return hits.flatMap((hit) => {
    if (!hit || (hit.kind !== 'Issue' && hit.kind !== 'PullRequest')) return []
    const {issueState, prState, ...details} = hit
    return [{...details, state: issueState ?? prState ?? ''}]
  })
}

export async function findRepository(nameWithOwner: string): Promise<Repo> {
  const ref = nameWithOwner.trim().match(/^(?:https:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+)\/?$/i)
  if (!ref) throw new Error('Enter a repository as owner/name.')
  const [, owner, name] = ref
  const data = await graphql<{repository: Repo | null}>(
    `
    query Repository($owner: String!, $name: String!) {
      repository(owner: $owner, name: $name) { ${repository} }
    }`,
    {owner, name},
  )
  if (!data.repository) throw new Error(`Cannot access ${owner}/${name}.`)
  return data.repository
}
