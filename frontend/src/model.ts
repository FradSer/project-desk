export type Layout = 'TABLE_LAYOUT' | 'BOARD_LAYOUT' | 'ROADMAP_LAYOUT'
export type Option = {
  id: string
  name: string
  color?: string
  description?: string
  startDate?: string
  duration?: number
}
export type Field = {
  id: string
  issueFieldId?: string
  isIssueField?: boolean
  name: string
  type: string
  options?: Option[]
}
export type View = {
  id: string
  name: string
  number: number
  layout: Layout
  filter: string
  fields: string[]
  sort: {field: string; direction: 'ASC' | 'DESC'}[]
  group?: string
  column?: string
  slice?: string
  sum?: string
  hierarchy?: boolean
  widths?: Record<string, number>
  start?: string
  end?: string
  hidden?: string[]
  limits?: Record<string, number>
}
export type Actor = {id: string; login: string; avatarUrl?: string}
export type Repo = {id: string; nameWithOwner: string; isPrivate: boolean}
export type Link = {id: string; title: string; url: string; number: number; state: string}
export type ItemPermissions = Partial<
  Record<
    'assign' | 'close' | 'label' | 'reopen' | 'update' | 'fields' | 'milestone' | 'type' | 'metadata',
    boolean
  >
>
export type Item = {
  id: string
  contentId: string
  kind: 'Issue' | 'PullRequest' | 'DraftIssue' | 'Redacted'
  permissions?: ItemPermissions
  title: string
  body: string
  number?: number
  url?: string
  state: string
  stateReason?: string
  isDraft?: boolean
  repo?: Repo
  archived: boolean
  createdAt: string
  updatedAt: string
  closedAt?: string
  author?: string
  assignees: Actor[]
  labels: Option[]
  milestone?: Option
  issueType?: Option
  reviewers?: string[]
  parent?: Link
  progress?: {total: number; completed: number}
  linked: Link[]
  comments?: Comment[] // Orbit only. GitHub discussions are read on demand.
  values: Record<string, string | number> // Custom field ID -> raw scalar or option ID
}
export type Target = {owner: string; number: number; user?: boolean}
export type StatusUpdate = {
  id: string
  status: string
  body: string
  createdAt: string
  author?: string
  startDate?: string
  targetDate?: string
}
export type Workflow = {
  id: string
  name: string
  enabled: boolean
  number: number
  fullDatabaseId?: string
  createdAt?: string
  updatedAt?: string
}
export type ProjectSummary = Target & {
  id: string
  title: string
  url: string
  closed: boolean
  public: boolean
  template?: boolean
  updatedAt: string
}
export type Project = ProjectSummary & {
  viewer: Actor
  canUpdate: boolean
  canClose?: boolean
  canReopen?: boolean
  shortDescription: string
  readme: string
  fields: Field[]
  views: View[]
  items: Item[]
  repositories: Repo[]
  statusUpdates: StatusUpdate[]
  workflows: Workflow[]
  warnings?: string[]
}
export type Comment = {
  id: string
  author: string
  avatarUrl?: string
  body: string
  createdAt: string
  url?: string
}
export type Choices = {assignees: Actor[]; labels: Option[]; milestones: Option[]; issueTypes: Option[]}
export type NewField = {name: string; type: string; options?: Option[]}
export type IssueEdit = {
  title?: string
  body?: string
  state?: string
  milestoneId?: string | null
  issueTypeId?: string | null
  assigneeIds?: string[]
  labelIds?: string[]
}
export type Extra = {comments: Comment[]; children: Link[]}
export type SummaryEdit = {
  title?: string
  shortDescription?: string
  readme?: string
  closed?: boolean
  public?: boolean
}
// View settings use field names, Item.values uses field IDs. Field types follow ProjectV2FieldType.
// Options for Labels use hex colors, single selects use GitHub color names, Milestone.name = title.
