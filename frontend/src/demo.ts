// The offline workspace uses fictional people and repositories. No private
// project data or credentials are bundled with the application.
import type {Actor, Field, Item, Option, Project, View} from './model'
import {aggregateChildren, timestamp, toLink} from './project'

export const sampleKey = 'desk:sample:v2'
const people: Actor[] = ['alex', 'mina', 'chen', 'sam'].map((login) => ({id: login, login}))
const repos = ['orbit-desktop', 'orbit-web', 'orbit-core', 'orbit-docs'].map((id) => ({
  id,
  nameWithOwner: 'OrbitLab/' + id,
  isPrivate: true,
}))
const labels: Option[] = [
  {id: 'enh', name: 'enhancement', color: 'a2eeef'},
  {id: 'bug', name: 'bug', color: 'd73a4a'},
  {id: 'doc', name: 'documentation', color: '0075ca'},
  {id: 'q', name: 'question', color: 'd876e3'},
  {id: 'a11y', name: 'accessibility', color: 'ffdd80'},
  {id: 'design', name: 'design', color: 'c397ff'},
]
const types = [
  {id: 'feature', name: 'Feature', color: 'BLUE'},
  {id: 'bug', name: 'Bug', color: 'RED'},
  {id: 'task', name: 'Task', color: 'YELLOW'},
]
const status: Option[] = [
  {id: 'todo', name: 'Todo', color: 'GREEN', description: "This item hasn't been started"},
  {id: 'active', name: 'In Progress', color: 'YELLOW', description: 'This is actively being worked on'},
  {id: 'done', name: 'Done', color: 'PURPLE', description: 'This has been completed'},
]
const priority: Option[] = [
  {id: 'urgent', name: 'Urgent', color: 'PINK'},
  {id: 'high', name: 'High', color: 'RED'},
  {id: 'medium', name: 'Medium', color: 'YELLOW'},
  {id: 'low', name: 'Low', color: 'GREEN'},
]
const fields: Field[] = [
  {id: 'title', type: 'TITLE', name: 'Title'},
  {id: 'owner', type: 'ASSIGNEES', name: 'Assignees'},
  {id: 'status', type: 'SINGLE_SELECT', name: 'Status', options: status},
  {id: 'labels', type: 'LABELS', name: 'Labels'},
  {id: 'prs', type: 'LINKED_PULL_REQUESTS', name: 'Linked pull requests'},
  {id: 'milestone', type: 'MILESTONE', name: 'Milestone'},
  {id: 'repo', type: 'REPOSITORY', name: 'Repository'},
  {id: 'type', type: 'ISSUE_TYPE', name: 'Type'},
  {id: 'reviews', type: 'REVIEWERS', name: 'Reviewers'},
  {id: 'parent', type: 'PARENT_ISSUE', name: 'Parent issue'},
  {id: 'progress', type: 'SUB_ISSUES_PROGRESS', name: 'Sub-issues progress'},
  {id: 'created', type: 'CREATED', name: 'Created'},
  {id: 'updated', type: 'UPDATED', name: 'Updated'},
  {id: 'closed', type: 'CLOSED', name: 'Closed'},
  {id: 'priority', name: 'Priority', type: 'SINGLE_SELECT', options: priority},
  {id: 'notes', name: 'Notes', type: 'TEXT'},
  {id: 'start', name: 'Start date', type: 'DATE'},
  {id: 'target', name: 'Target date', type: 'DATE'},
  {id: 'points', name: 'Estimate', type: 'NUMBER'},
]
const columns = ['Title', 'Repository', 'Status', 'Priority', 'Assignees', 'Labels']
const views: View[] = [
  {
    id: 'all',
    number: 1,
    name: 'Overview',
    layout: 'TABLE_LAYOUT',
    filter: '',
    fields: [...columns, 'Type', 'Estimate', 'Sub-issues progress'],
    sort: [],
  },
  {
    id: 'board',
    number: 2,
    name: 'Board',
    layout: 'BOARD_LAYOUT',
    filter: '',
    fields: ['Title', 'Assignees', 'Labels', 'Priority', 'Estimate'],
    column: 'Status',
    sort: [],
  },
  {
    id: 'unassigned',
    number: 3,
    name: 'Unassigned',
    layout: 'TABLE_LAYOUT',
    filter: 'is:open no:assignee',
    fields: ['Title', 'Assignees', 'Priority', 'Repository', 'Created'],
    sort: [{field: 'Created', direction: 'DESC'}],
  },
  {
    id: 'roadmap',
    number: 4,
    name: 'Roadmap',
    layout: 'ROADMAP_LAYOUT',
    filter: '',
    fields: ['Title', 'Start date', 'Target date', 'Assignees'],
    sort: [{field: 'Start date', direction: 'ASC'}],
    start: 'Start date',
    end: 'Target date',
  },
]
const rows: [string, number, number, number, number, number, ('pr' | 'draft')?][] = [
  ['Resume a workspace on a second device', 0, 0, 1, 0, 0],
  ['Restore keyboard focus after closing a command menu', 0, 1, 1, 1, 1],
  ['Make team templates searchable by tag', 1, 0, 2, -1, 0],
  ['Document the extension lifecycle', 3, 2, 3, 2, 2, 'pr'],
  ['Preserve local changes when a sync request times out', 2, 1, 0, 0, 1],
  ['Offer a compact sidebar for narrow windows', 0, 0, 3, -1, 5],
  ['Add screen reader labels to the sharing controls', 1, 1, 2, 3, 4],
  ['Ship a new workspace invitation flow', 1, 1, 1, 1, 0],
  ['Support offline editing for pinned documents', 2, 0, 1, 2, 0],
  ['Publish a guide to importing a workspace', 3, 0, 2, -1, 2],
  ['Fix stale previews when changing branches', 0, 2, 1, 0, 1],
  ['Improve empty states for external collaborators', 1, 0, 3, -1, 5],
  ['Keep saved searches in the quick switcher', 0, 1, 2, 3, 0],
  ['Check the update channel after waking from sleep', 0, 0, 2, -1, 1],
  ['Define how plugin permissions are presented', 3, 0, 3, 2, 3],
  ['Cache repository metadata for the offline index', 2, 1, 2, 0, 0, 'pr'],
  ['Move sync retries to a background queue', 2, 2, 1, 3, 0],
  ['Add a keyboard shortcut to pin a tab', 0, 0, 3, -1, 0],
  ['Write migration notes for the next release', 3, 0, 2, 1, 2],
  ['Explore a local-first reading list', 0, 0, 3, -1, 3, 'draft'],
  ['Test invitations with expired links', 1, 1, 1, 1, 1],
  ['Translate invite emails into Spanish', 1, 2, 2, 2, 2],
  ['Make the account picker accessible from the keyboard', 1, 0, 2, -1, 4],
  ['Refresh the release checklist', 3, 2, 2, 1, 2],
]
const date = (days: number) => new Date(Date.now() + days * 864e5).toISOString()
const workflowNames = [
  'Auto-add sub-issues to project',
  'Auto-add to project',
  'Auto-close issue',
  'Item added to project',
  'Item closed',
  'Item reopened',
  'Pull request linked to issue',
  'Pull request merged',
]
export function sample(): Project {
  const items = rows.map(([title, r, s, p, a, l, kind], index): Item => {
    const id = 'item-' + index,
      repo = kind === 'draft' ? undefined : repos[r]
    const n = 102 + index
    const values: Item['values'] = {
      status: status[s].id,
      priority: priority[p].id,
      points: [3, 5, 8, 2, 1][index % 5],
    }
    const start = (index % 13) - 8 - (s === 2 ? 6 : 0)
    values.start = date(start).slice(0, 10)
    values.target = date(start + 3 + (index % 6)).slice(0, 10)
    if (index === 0) values.notes = 'Confirm how a handoff works when the source device is offline.'
    if (index === 4) values.notes = 'Keep local edits until the server acknowledges the retry.'
    if (index === 14) values.notes = 'Pick the minimum permissions for a new plugin.'
    return {
      id,
      contentId: id,
      kind: kind === 'draft' ? 'DraftIssue' : kind === 'pr' ? 'PullRequest' : 'Issue',
      title,
      body:
        '## Goal\n\n' +
        title +
        '.\n\n## Acceptance criteria\n\n- [ ] Verify the primary flow on macOS.\n- [ ] Add a regression check and update the guide.',
      state: s === 2 ? (kind === 'pr' ? 'MERGED' : 'CLOSED') : 'OPEN',
      repo,
      number: repo ? n : undefined,
      createdAt: date(-30 + index),
      updatedAt: date(-index % 5),
      closedAt: s === 2 ? date(-index % 5) : undefined,
      archived: index === rows.length - 1,
      author: people[index % 4].login,
      assignees: a < 0 ? [] : [people[a]],
      labels: repo ? [labels[l]] : [],
      linked: [],
      issueType: kind ? undefined : types[l === 1 ? 1 : l === 0 ? 0 : 2],
      values,
      milestone: index % 3 ? undefined : {id: 'v1', name: '1.0'},
    }
  })
  for (const i of [20, 21, 22]) items[i].parent = toLink(items[7])
  items[4].linked = [toLink(items[15])]
  const p: Project = {
    id: 'demo',
    owner: 'OrbitLab',
    title: 'Orbit',
    number: 1,
    public: false,
    closed: false,
    canUpdate: true,
    url: '',
    updatedAt: timestamp(),
    viewer: people[0],
    fields,
    items,
    repositories: repos,
    views,
    statusUpdates: [],
    shortDescription: 'Plan, prioritize and ship Orbit across desktop, web, and core services.',
    readme:
      '## Try Orbit\n\n- Assign work in **Unassigned**.\n- Drag cards on the **Board** to change their status.\n- Adjust dates in **Roadmap**.\n\nYour sample edits stay on this device. Press ⌘ O in the desktop app to open a GitHub project.',
    workflows: workflowNames.map((name, i) => ({id: 'workflow-' + i, name, enabled: true, number: i + 1})),
  }
  aggregateChildren(p)
  return structuredClone(p)
}
