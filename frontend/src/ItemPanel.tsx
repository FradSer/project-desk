import {useLayoutEffect, useRef, useState, type KeyboardEvent} from 'react'
import {Button, CounterLabel, IconButton, ProgressBar, StateLabel, TextInput} from '@primer/react'
import {
  ArchiveIcon,
  IssueClosedIcon,
  IssueReopenedIcon,
  LinkExternalIcon,
  LinkIcon,
  LockIcon,
  PencilIcon,
  PlusIcon,
  RepoIcon,
  SyncIcon,
  TrashIcon,
  XIcon,
} from '@primer/octicons-react'
import type {Comment, Item, Link} from './model'
import {useDesk} from './desk'
import {editContent, editRelationship, getItem} from './actions'
import {extras} from './githubRead'
import {comment} from './githubWrite'
import {humanDate, localId, timestamp, toLink} from './project'
import {Busy, Face, Failure, ItemIcon, Menu, useResource} from './ui'
import {FieldCell} from './Cells'
import {Markdown, MarkdownEditor} from './ProjectPanels'
import './item-panel.css'

type SampleItem = Item & {comments?: Comment[]}

function State({item}: {item: Item}) {
  const pr = item.kind === 'PullRequest'
  if (item.state === 'MERGED') return <StateLabel status="pullMerged">Merged</StateLabel>
  if (item.state === 'CLOSED') {
    if (item.stateReason === 'NOT_PLANNED')
      return <StateLabel status="issueClosedNotPlanned">Not planned</StateLabel>
    return <StateLabel status={pr ? 'pullClosed' : 'issueClosed'}>Closed</StateLabel>
  }
  if (item.isDraft || item.kind === 'DraftIssue')
    return <StateLabel status={pr ? 'draft' : 'issueDraft'}>Draft</StateLabel>
  return <StateLabel status={pr ? 'pullOpened' : 'issueOpened'}>Open</StateLabel>
}

export function ItemPanel({item, close}: {item: Item; close: () => void}) {
  const {
    p,
    live,
    modal,
    picker,
    commentDraft,
    writing,
    handle,
    commit,
    prompt,
    membership,
    openGitHub,
    openItem,
    setModal,
    add,
    setNotice,
  } = useDesk()
  const [editing, setEditing] = useState<{field: 'title' | 'body'; value: string; original: string}>()
  const [reply, setReply] = useState(commentDraft ?? '')
  const [revision, setRevision] = useState(0)
  const reload = () => setRevision((n) => n + 1)
  const draft = item.kind === 'DraftIssue',
    issue = item.kind === 'Issue'
  const title = item.title + (item.number ? ' #' + item.number : '')
  const canWrite = p.canUpdate && item.kind !== 'Redacted'
  const canEdit = canWrite && item.permissions?.update !== false
  const canManageChildren = canWrite && item.permissions?.metadata !== false
  const editable = canEdit && !writing
  const {data, error} = useResource(
    () => (live ? extras(item) : Promise.resolve({children: [], comments: []})),
    [item.contentId, item.updatedAt, item.progress?.total, item.progress?.completed, revision].join('/'),
  )
  const children =
    live && data ? data.children : p.items.filter((c) => c.parent?.id === item.contentId).map(toLink)
  const comments = live ? (data?.comments ?? []) : ((item as SampleItem).comments ?? [])
  const total = live && !data ? (item.progress?.total ?? children.length) : children.length
  const completed =
    live && !data ? (item.progress?.completed ?? 0) : children.filter((c) => c.state === 'CLOSED').length
  const otherFields = p.fields.filter(
    (f) =>
      !['Title', 'Repository', 'Parent issue', 'Sub-issues progress', 'Created', 'Updated', 'Closed'].includes(
        f.name,
      ),
  )
  const exit = useRef<HTMLButtonElement>(null)
  const commentActions = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    // Loading the discussion can push a prefilled comment below the fold.
    if (commentDraft && reply === commentDraft) commentActions.current?.scrollIntoView({block: 'nearest'})
  }, [commentDraft, data])
  useLayoutEffect(() => {
    const previous = document.activeElement
    if (!commentDraft) exit.current?.focus({preventScroll: true})
    return () => {
      if (previous instanceof HTMLElement) previous.focus({preventScroll: true})
    }
  }, [])

  useLayoutEffect(() => {
    if (!picker && !modal && document.activeElement === document.body) exit.current?.focus({preventScroll: true})
  })

  function leave(action: () => void) {
    if (reply.trim() || (editing && editing.value !== editing.original)) {
      prompt({
        title: 'Discard changes?',
        label: 'Discard changes',
        danger: true,
        text: 'Unsaved edits and comments will be lost.',
        accept: action,
      })
    } else action()
  }
  function keyboard(e: KeyboardEvent<HTMLElement>) {
    if (
      modal ||
      picker ||
      e.defaultPrevented ||
      !e.currentTarget.contains(e.target as Node) ||
      e.nativeEvent.isComposing
    )
      return
    if (e.key === 'Escape') {
      e.stopPropagation()
      e.preventDefault()
      if (!editing) leave(close)
      else if (editing.value === editing.original) setEditing(undefined)
      else
        prompt({
          title: 'Discard this edit?',
          label: 'Discard edit',
          danger: true,
          accept: () => setEditing(undefined),
        })
    } else if (e.key === 'Tab') {
      const focusable = Array.from(
        e.currentTarget.querySelectorAll<HTMLElement>(
          'button:enabled, a[href], input:enabled, textarea:enabled, select:enabled, [tabindex="0"]',
        ),
      ).filter((node) => node.tabIndex >= 0 && node.offsetParent)
      const first = focusable[0],
        last = focusable.at(-1)
      if ((e.shiftKey && e.target === first) || (!e.shiftKey && e.target === last)) {
        e.preventDefault()
        const next = e.shiftKey ? last : first
        next?.focus()
      }
    }
  }
  function open(link: Link) {
    const target = p.items.find((i) => i.contentId === link.id)
    if (target) leave(() => openItem(target))
    else if (link.url) openGitHub(link.url)
  }
  function unlink(child: Link) {
    prompt({
      title: 'Remove sub-issue?',
      label: 'Remove relationship',
      danger: true,
      text: 'Remove “' + child.title + '” from this parent? The issue will stay in its repository.',
      accept: async () => {
        await commit(editRelationship(item.id, child.id, false))
        reload()
      },
    })
  }
  function edit(field: 'title' | 'body') {
    setEditing({field, original: item[field], value: item[field]})
  }
  function save() {
    if (!editing || !editable || editing.value === editing.original) return
    const {field, value, original} = editing
    async function apply() {
      await commit(editContent(item.id, {[field]: field === 'title' ? value.trim() : value}))
      setEditing(undefined)
    }
    if (original !== item[field])
      prompt({
        title: 'Replace a newer edit?',
        label: 'Replace edit',
        danger: true,
        text: 'This item changed while you were editing. Saving will overwrite the newer ' + field + '.',
        accept: apply,
      })
    else void handle(apply)
  }
  async function post() {
    if (!reply.trim() || !canWrite || writing) return
    if (
      await handle(() =>
        commit(async (project, remote) => {
          const current: SampleItem = getItem(project, item.id)
          if (remote) await comment(current, reply)
          else {
            current.comments ??= []
            current.comments.push({id: localId(), author: p.viewer.login, createdAt: timestamp(), body: reply})
          }
          current.updatedAt = timestamp()
        }),
      )
    ) {
      setReply('')
      setNotice(live ? 'Comment posted' : 'Comment added to sample')
    }
  }
  const actions = editing && (
    <>
      <Button type="button" size="small" disabled={writing} onClick={() => setEditing(undefined)}>
        Cancel
      </Button>
      <Button
        size="small"
        variant="primary"
        disabled={
          !editable || editing.value === editing.original || (editing.field === 'title' && !editing.value.trim())
        }
        onClick={save}
      >
        Save
      </Button>
    </>
  )
  const closed = item.state === 'CLOSED'
  const canChangeState = item.state !== 'MERGED' && item.permissions?.[closed ? 'reopen' : 'close'] !== false
  const stateAction = (closed ? 'Reopen ' : 'Close ') + (issue ? 'issue' : 'pull request')
  function changeState() {
    prompt({
      title: stateAction + '?',
      label: stateAction,
      text: title + (live ? ' will be updated on GitHub.' : ' will be updated in this sample.'),
      accept: () => commit(editContent(item.id, {state: closed ? 'OPEN' : 'CLOSED'})),
    })
  }
  return (
    <div
      className="item-shade"
      onClick={(e) => {
        if (e.target === e.currentTarget && !modal && !picker) leave(close)
      }}
    >
      <aside className="item-panel" role="dialog" aria-modal="true" aria-label={title} onKeyDown={keyboard}>
        <div className="detail-header">
          {draft ? <ItemIcon item={item} /> : item.repo?.isPrivate ? <LockIcon /> : <RepoIcon />}
          <strong className="grow truncate">{item.repo?.nameWithOwner ?? 'Draft issue'}</strong>
          {item.archived && (
            <StateLabel size="small" status="archived">
              Archived
            </StateLabel>
          )}
          {item.url && (
            <Button size="small" trailingVisual={LinkExternalIcon} onClick={() => openGitHub(item.url!)}>
              View on GitHub
            </Button>
          )}
          {canWrite && (
            <Menu
              label="Item actions"
              items={[
                {
                  label: item.archived ? 'Restore item' : 'Archive item',
                  icon: <ArchiveIcon />,
                  disabled: writing,
                  run: () => leave(() => membership([item.id], item.archived ? 'restore' : 'archive')),
                },
                {
                  label: 'Remove from project',
                  icon: <TrashIcon />,
                  danger: true,
                  disabled: writing,
                  run: () => membership([item.id], 'remove'),
                },
              ]}
            />
          )}
          <IconButton
            ref={exit}
            aria-label="Close item panel"
            variant="invisible"
            icon={XIcon}
            onClick={() => leave(close)}
          />
        </div>
        <div className="detail-scroll">
          {item.parent && (
            <button className="plain detail-parent truncate" onClick={() => open(item.parent!)}>
              Parent · {item.parent.title} #{item.parent.number}
            </button>
          )}
          <div className="detail-heading">
            {editing?.field === 'title' ? (
              <>
                <TextInput
                  block
                  autoFocus
                  aria-label="Item title"
                  value={editing.value}
                  disabled={writing}
                  onChange={(e) => setEditing({...editing, value: e.target.value})}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && editing.value.trim() && editable) save()
                  }}
                />
                {actions}
              </>
            ) : (
              <>
                <h2 className="grow">
                  {item.title}
                  {item.number && <span className="muted"> #{item.number}</span>}
                </h2>
                {canEdit && (
                  <Button
                    size="small"
                    aria-label="Edit title"
                    disabled={writing || !!editing}
                    onClick={() => edit('title')}
                  >
                    Edit
                  </Button>
                )}
              </>
            )}
          </div>
          <div className="detail-meta muted">
            <State item={item} />
            <span>
              {item.author && <strong>{item.author} </strong>}
              {draft ? 'created' : 'opened'} on {humanDate(item.createdAt)}
            </span>
          </div>
          <div className="detail-columns">
            <div className="detail-thread">
              <article className="detail-post">
                {editing?.field !== 'body' && (
                  <div className="detail-toolbar">
                    <strong>Description</strong>
                    {canEdit && (
                      <IconButton
                        aria-label="Edit description"
                        icon={PencilIcon}
                        variant="invisible"
                        size="small"
                        disabled={writing || !!editing}
                        onClick={() => edit('body')}
                      />
                    )}
                  </div>
                )}
                {editing?.field === 'body' ? (
                  <div className="detail-editor">
                    <MarkdownEditor
                      label="Edit description"
                      autoFocus
                      disabled={writing}
                      value={editing.value}
                      change={(value) => setEditing({...editing, value})}
                    />
                    <div className="formActions">{actions}</div>
                  </div>
                ) : (
                  <div className="detail-content">
                    <Markdown>{item.body || '_No description provided._'}</Markdown>
                  </div>
                )}
              </article>
              {issue && (canManageChildren || total > 0) && (
                <section className="detail-children">
                  <div className="detail-row">
                    <h3>Sub-issues</h3>
                    {total > 0 && (
                      <>
                        <span className="muted">
                          {completed} / {total}
                        </span>
                        <ProgressBar
                          className="grow"
                          barSize="small"
                          aria-label="Sub-issues completed"
                          progress={(100 * completed) / total}
                        />
                      </>
                    )}
                  </div>
                  {children.map((child) => (
                    <div className="detail-row" key={child.id}>
                      <ItemIcon item={{kind: 'Issue', state: child.state}} />
                      <button
                        className="plain grow detail-link truncate"
                        title={child.title}
                        onClick={() => open(child)}
                      >
                        {child.title} <span className="muted">#{child.number}</span>
                      </button>
                      {canManageChildren && (
                        <IconButton
                          size="small"
                          variant="invisible"
                          aria-label={'Remove sub-issue ' + child.title}
                          disabled={writing}
                          icon={XIcon}
                          onClick={() => unlink(child)}
                        />
                      )}
                    </div>
                  ))}
                  {canManageChildren && (
                    <div className="detail-row">
                      <Button
                        size="small"
                        leadingVisual={PlusIcon}
                        disabled={writing}
                        onClick={() => add({parent: item, mode: 'child'})}
                      >
                        Create sub-issue
                      </Button>
                      <Button
                        size="small"
                        leadingVisual={LinkIcon}
                        disabled={writing}
                        onClick={() => add({parent: item, mode: 'existing'})}
                      >
                        Add existing
                      </Button>
                    </div>
                  )}
                </section>
              )}
              {draft ? (
                canWrite && (
                  <div className="detail-row">
                    <Button
                      variant="primary"
                      disabled={writing || !!editing}
                      onClick={() => setModal({type: 'convert', item})}
                    >
                      Convert to issue
                    </Button>
                  </div>
                )
              ) : (
                <>
                  <div className="detail-row">
                    <h3>Discussion</h3>
                    <CounterLabel>{comments.length}</CounterLabel>
                    <span className="grow" />
                    {live && (
                      <IconButton
                        size="small"
                        variant="invisible"
                        aria-label="Refresh discussion"
                        icon={SyncIcon}
                        onClick={reload}
                      />
                    )}
                  </div>
                  {error ? (
                    <Failure text={error} />
                  ) : live && !data ? (
                    <Busy text="Loading discussion…" />
                  ) : (
                    !comments.length && <span className="muted">No comments yet.</span>
                  )}
                  {comments.map((c) => (
                    <article className="detail-post" key={c.id}>
                      <div className="detail-toolbar">
                        <div className="inline">
                          <Face who={{id: c.author, login: c.author, avatarUrl: c.avatarUrl}} />
                          <strong>{c.author}</strong>
                          <span className="muted">on {humanDate(c.createdAt)}</span>
                        </div>
                        {c.url && (
                          <IconButton
                            icon={LinkExternalIcon}
                            aria-label="Open comment on GitHub"
                            variant="invisible"
                            size="small"
                            onClick={() => openGitHub(c.url!)}
                          />
                        )}
                      </div>
                      <div className="detail-content">
                        <Markdown>{c.body}</Markdown>
                      </div>
                    </article>
                  ))}
                  {canWrite && (
                    <>
                      <MarkdownEditor
                        label="Add a comment"
                        value={reply}
                        change={setReply}
                        autoFocus={!!commentDraft}
                        rows={4}
                        disabled={writing}
                      />
                      <div className="formActions" ref={commentActions}>
                        {canChangeState && (
                          <Button
                            disabled={writing}
                            leadingVisual={closed ? IssueReopenedIcon : IssueClosedIcon}
                            onClick={changeState}
                          >
                            {stateAction}
                          </Button>
                        )}
                        <Button variant="primary" disabled={writing || !reply.trim()} onClick={post}>
                          Comment
                        </Button>
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
            <div className="detail-properties">
              {otherFields.map((field) => (
                <div key={field.id} className="detail-field">
                  <h3>{field.name}</h3>
                  <FieldCell field={field} item={item} sidebar />
                </div>
              ))}
              <div className="detail-field muted">Updated {humanDate(item.updatedAt)}</div>
            </div>
          </div>
        </div>
      </aside>
    </div>
  )
}
