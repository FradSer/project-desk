import {useEffect, useId, useLayoutEffect, useRef, useState} from 'react'
import {IconButton} from '@primer/react'
import {
  ArrowUpIcon,
  BookIcon,
  CalendarIcon,
  ChevronDownIcon,
  FlameIcon,
  PaperclipIcon,
  CommentIcon,
  IssueOpenedIcon,
  LightBulbIcon,
  ListOrderedIcon,
  NoteIcon,
  PlusIcon,
  ProjectIcon,
  ProjectRoadmapIcon,
  PulseIcon,
  SquareFillIcon,
  TableIcon,
  TasklistIcon,
  TrashIcon,
  ZapIcon,
} from '@primer/octicons-react'
import {aiSession} from './aiSettings'
import {ItemIcon, LayoutIcon} from './ui'
import {questionLimit, quoteDraft, type Skill, type useThreads} from './aiThreads'
import {useDesk} from './desk'
import {ghpmCommand, ghpmSkills, type GhpmCommand} from './ghpm'
import {GhpmReport} from './GhpmReport'

type Choice = Skill & {
  icon: typeof BookIcon
  id?: GhpmCommand['id']
  requires?: 'canManage' | 'canComment'
  hint?: string
  suggestOnItem?: boolean
  custom?: boolean
}
const commandIcons = {
  'ghpm-init': ProjectIcon,
  'ghpm-status': PulseIcon,
  'ghpm-view': TableIcon,
  'ghpm-suggest': LightBulbIcon,
  'ghpm-issue': IssueOpenedIcon,
  'ghpm-work': TasklistIcon,
}
const commands = ghpmSkills.map((s) => ({
  ...s,
  prompt: '/' + s.id + ' ',
  icon: commandIcons[s.id],
  hint: s.id === 'ghpm-work' ? 'Outline the next steps' : s.hint,
}))
const skills: Choice[] = [
  {
    name: 'Summarize',
    hint: 'Highlight progress and open questions',
    icon: PulseIcon,
    suggestOnItem: true,
    prompt: 'Summarize progress, risks and remaining work. Cite the relevant items.',
  },
  {
    name: 'Prioritize',
    icon: ListOrderedIcon,
    prompt: 'Rank the most important items, explain the trade-offs and suggest priorities.',
  },
  {
    name: 'Plan a sprint',
    icon: ProjectRoadmapIcon,
    prompt: 'Plan a sprint from these items. Flag dependencies and missing estimates or capacity.',
  },
  {
    name: 'Draft comment',
    hint: 'Suggest a next step',
    icon: CommentIcon,
    requires: 'canComment',
    suggestOnItem: true,
    prompt: 'Draft a concise comment for this item with a specific next step. Return only the comment.',
  },
  {
    name: 'Draft status update',
    icon: NoteIcon,
    prompt: 'Draft a short project status update covering progress, risks and next steps.',
  },
  {
    name: 'Break down work',
    hint: 'Prepare drafts for review',
    icon: TasklistIcon,
    requires: 'canManage',
    suggestOnItem: true,
    prompt: 'Break this work into project drafts with acceptance criteria. Propose them for review.',
  },
]

const risk: Choice = {
  name: 'What’s at risk?',
  icon: FlameIcon,
  hint: 'Spot blockers and missing owners',
  prompt:
    'Which items are at risk? Investigate blockers, missing owners and conflicting dates. Cite the evidence and suggest next steps.',
}
const starters: Choice[] = [
  {
    name: 'What’s the latest?',
    icon: CalendarIcon,
    hint: 'Review progress and next steps',
    prompt: 'Check recent progress, open questions and next steps. Cite specific issues and pull requests.',
  },
  {
    name: 'What needs my attention?',
    icon: ListOrderedIcon,
    hint: 'Find high-priority work',
    prompt: 'What needs my attention first? Check ownership, priority and urgency, and cite the items.',
  },
  risk,
]

type Chat = ReturnType<typeof useThreads>
function ChatContext({chat, model}: {chat: Chat; model: string}) {
  const {p, view, setModal} = useDesk()
  const {selected, context, subject, thread, update, projectWide} = chat
  const size = selected.length || chat.items.length
  const label = projectWide
    ? 'Project · ' + p.title
    : subject
      ? subject.number
        ? '#' + subject.number
        : 'Draft'
      : view.name +
        ' · ' +
        (context.count < size ? context.count + ' of ' + size : context.count) +
        (selected.length ? ' selected' : size === 1 ? ' item' : ' items')
  const Layout = LayoutIcon[view.layout]
  const config = aiSession()
  if (!config) return null
  return (
    <details
      className="aiContext"
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && e.currentTarget.open) {
          e.preventDefault()
          e.stopPropagation()
          e.currentTarget.open = false
          e.currentTarget.querySelector('summary')?.focus()
        }
      }}
    >
      <summary className="caption" title="Preview project data">
        {projectWide ? <ProjectIcon /> : subject ? <ItemIcon item={subject} /> : <Layout />}
        <span className="truncate">
          {label}
          {chat.includeDescription && ' + description'}
          {projectWide && thread.readText && ' + text'}
        </span>
        <ChevronDownIcon size={12} />
      </summary>
      <div className="aiContextPreview">
        <strong>{projectWide ? p.title + ' · ' + view.name : (subject?.title ?? view.name)}</strong>
        {chat.canSearch && (
          <label className="pp-row aiDescription">
            <input
              type="checkbox"
              checked={projectWide}
              disabled={!!thread.pending}
              onChange={(e) => update({viewOnly: !e.target.checked, readText: false})}
            />
            Search across all project views
          </label>
        )}
        {projectWide && (
          <>
            <div className="caption">
              {new URL(config.baseURL).host} gets the project and view names first, then matching titles,
              fields, links and counts from {context.total} active {context.total === 1 ? 'item' : 'items'}.
            </div>
            <label className="pp-row aiDescription">
              <input
                type="checkbox"
                checked={!!thread.readText}
                disabled={!!thread.pending}
                onChange={(e) => update({readText: e.target.checked})}
              />
              Share descriptions, comments, README and status updates for this question
            </label>
          </>
        )}
        {subject?.body && (
          <label className="pp-row aiDescription">
            <input
              type="checkbox"
              checked={chat.includeDescription}
              disabled={!!thread.pending}
              onChange={(e) => update({description: e.target.checked ? subject.body : ''})}
            />
            Include description
          </label>
        )}
        {!projectWide && (
          <div className="caption">
            Shared with {new URL(config.baseURL).host} when you ask.
            {context.total < size && ' ' + (size - context.total) + ' hidden.'}
            {context.count < context.total && ' Partial snapshot.'}
          </div>
        )}
        {!projectWide && (
          <textarea className="input" rows={4} readOnly aria-label="Project data" value={context.text} />
        )}
        <button
          type="button"
          className="textLink caption truncate"
          aria-label={'Change model, ' + model}
          disabled={!!thread.pending}
          onClick={() => setModal({type: 'aiSettings'})}
        >
          {model}
        </button>
      </div>
    </details>
  )
}

export function AIComposer({chat, model}: {chat: Chat; model?: string}) {
  const {prompt, setNotice, setModal, handle} = useDesk()
  const skillId = useId()
  const [show, setShow] = useState(false)
  const [index, setIndex] = useState(-1)
  const [report, setReport] = useState<GhpmCommand>()
  const input = useRef<HTMLTextAreaElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const {thread, update, ask, stop, custom, saveSkills} = chat
  const {question = '', pending, lines} = thread
  const command = ghpmCommand(question)
  const slash = question.startsWith('/') && !command
  const choosing = slash || show
  const query = slash ? question.slice(1).trim().toLowerCase() : ''
  const choices: Choice[] = commands.filter((s) => s.local || model)
  if (model) {
    choices.push(...skills.filter((s) => !s.requires || chat[s.requires]))
    choices.push(...custom.map(({name, prompt}) => ({name, prompt, icon: BookIcon, custom: true})))
  }
  const matches = choices.filter((s) => s.name.toLowerCase().includes(query) || s.id?.includes(query))
  const first = !lines?.length && !pending && !report && !thread.error
  const suggestions = !model
    ? matches
    : thread.itemId
      ? [
          ...choices.filter((s) => s.suggestOnItem),
          ...choices.filter((s) => s.id === 'ghpm-work'),
          risk,
        ].slice(0, 3)
      : starters
  const options = choosing ? matches : first && !question ? suggestions : []
  const last = lines?.filter((line) => line.role === 'user').at(-1)?.text
  const reusable = slash ? last : question.trim() || last
  const canSave =
    model && reusable && !ghpmCommand(reusable) && ![...skills, ...custom].some((s) => s.prompt === reusable)
  const canSend =
    !pending &&
    !choosing &&
    !!question.trim() &&
    ((model && !chat.context.descriptionTooLong) || command?.local) &&
    !(command?.id === 'ghpm-issue' && !command.argument)
  function send() {
    if (!canSend) return
    if (command?.local) {
      choose('')
      setReport(command)
    } else {
      void ask([...starters, ...matches].find((s) => s.prompt === question.trim())?.name)
    }
  }

  useLayoutEffect(() => {
    const el = input.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = el.scrollHeight + 'px'
  }, [question, chat.expanded])
  useLayoutEffect(() => {
    const el = input.current
    if (!el) return
    el.focus({preventScroll: true})
    const cursor = chat.viewport.cursor
    if (cursor && el.value) {
      el.setSelectionRange(cursor.selectionStart, cursor.selectionEnd, cursor.selectionDirection)
      el.scrollTop = cursor.scrollTop
    }
    return () => {
      const {selectionStart, selectionEnd, selectionDirection, scrollTop} = el
      chat.viewport.cursor = el.value
        ? {selectionStart, selectionEnd, selectionDirection, scrollTop}
        : undefined
    }
  }, [chat.viewport])
  useEffect(() => {
    if (choosing) document.getElementById(skillId + index)?.scrollIntoView({block: 'nearest'})
  }, [index, choosing])

  function choose(text: string) {
    setReport(undefined)
    update({question: text})
    setShow(false)
    setIndex(text.startsWith('/') && !ghpmCommand(text) ? 0 : -1)
    input.current?.focus()
  }
  function add(text: string) {
    prompt({
      title: 'Save as skill',
      label: 'Save skill',
      input: '',
      hint: 'Skill name',
      text: 'Save this prompt on this device for this project?\n\n' + text,
      accept: (name) => {
        if (
          [...custom, ...skills, ...commands].some((s) => s.name.toLowerCase() === name.toLowerCase()) ||
          ghpmSkills.some((s) => s.id === name.toLowerCase())
        )
          throw Error('Choose a unique skill name.')
        saveSkills([...custom, {name, prompt: text}])
        setNotice('Skill saved. Type / to use it.')
        setShow(false)
      },
    })
  }
  async function attach(selected: File) {
    if (!/\.(txt|md|diff|patch|json|csv)$/i.test(selected.name))
      throw Error('Choose a text, Markdown, diff, patch, JSON or CSV file.')
    if (selected.size > questionLimit * 4)
      throw Error('Choose a smaller file or paste an excerpt of up to 4,000 characters.')
    const draft = input.current
    const text = await selected.text()
    if (!draft || draft !== input.current || draft.readOnly) return
    choose(quoteDraft(draft.value, text, selected.name))
  }
  const list = (choosing || first) && (
    <div
      id={skillId}
      className={choosing ? 'aiSkills' : 'aiSkills aiSuggestions'}
      hidden={!choosing && !!question}
    >
      {choosing && <div className="hint">Skills</div>}
      {options.map(({name, prompt: text, icon: Icon, id, custom: editable, hint}, i) => (
        <div className="pp-row" key={text + name}>
          <button
            className="choice grow"
            id={skillId + i}
            aria-pressed={index === i}
            title={text}
            onClick={() => choose(text)}
          >
            <Icon />
            <span className="truncate">{name}</span>
            {choosing ? (
              id && <span className="caption">/{id}</span>
            ) : (
              <span className="aiSuggestionHint caption truncate">{hint || text}</span>
            )}
          </button>
          {editable && (
            <IconButton
              aria-label={'Delete ' + name}
              icon={TrashIcon}
              size="small"
              variant="invisible"
              onClick={() =>
                prompt({
                  title: 'Delete skill?',
                  label: 'Delete skill',
                  text: name,
                  danger: true,
                  accept: () => saveSkills(custom.filter((s) => s.name !== name)),
                })
              }
            />
          )}
        </div>
      ))}
      {choosing && !matches.length && <div className="hint">No matching skills</div>}
      {choosing && canSave && (
        <button className="choice" onClick={() => add(reusable)}>
          <PlusIcon /> Save prompt as skill
        </button>
      )}
    </div>
  )
  return (
    <>
      {report && !choosing && <GhpmReport command={report} chat={chat} close={() => setReport(undefined)} />}
      <div className="aiInputArea" data-start={first}>
        {first && <ProjectIcon className="aiWatermark" aria-hidden="true" size={172} />}
        {!first && list}
        {!model && !pending && !choosing && (
          <div className="hint">
            {!aiSession() ? (
              <>
                Use local skills or{' '}
                <button className="textLink" onClick={() => setModal({type: 'aiSettings'})}>
                  connect a model
                </button>
                .
              </>
            ) : thread.itemId ? (
              'This item is unavailable. Go back to project chat.'
            ) : (
              'No items to share. Adjust the filter or selection.'
            )}
          </div>
        )}
        {chat.context.descriptionTooLong && (
          <div className="hint" role="alert">
            Description too long. Deselect it in the context menu to continue.
          </div>
        )}
        <div className="aiComposer">
          {command && (
            <div className="caption">
              {command.id === 'ghpm-work' && !command.argument && chat.selectedItem?.number
                ? 'Plan work for #' + chat.selectedItem.number
                : command.hint}
            </div>
          )}
          <textarea
            ref={input}
            rows={1}
            className="bare"
            value={question}
            aria-label="Ask AI"
            aria-controls={list ? skillId : undefined}
            aria-activedescendant={options[index] ? skillId + index : undefined}
            readOnly={!!pending}
            placeholder={
              !model
                ? 'Type / for local skills…'
                : lines?.length || pending
                  ? 'Ask a follow-up…'
                  : chat.projectWide
                    ? 'Ask about this project…'
                    : 'Ask AI anything…'
            }
            maxLength={questionLimit}
            onChange={(e) => choose(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || pending) return
              if ((choosing || index >= 0) && e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                choose(slash ? '' : question)
              } else if (options.length && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
                e.preventDefault()
                setIndex(
                  index < 0
                    ? e.key === 'ArrowUp'
                      ? options.length - 1
                      : 0
                    : (index + (e.key === 'ArrowUp' ? -1 : 1) + options.length) % options.length,
                )
              } else if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                if (options[index]) choose(options[index].prompt)
                else if (!choosing) send()
              }
            }}
          />
          <div className="pp-row aiTools">
            {model && !command?.local ? (
              <ChatContext chat={chat} model={model} />
            ) : (
              <span className="caption">On device</span>
            )}
            <span className="grow" />
            <IconButton
              aria-label="Skills"
              icon={ZapIcon}
              size="small"
              variant="invisible"
              disabled={!!pending}
              aria-expanded={choosing}
              onClick={() => {
                if (slash) choose('')
                else {
                  setIndex(show ? -1 : 0)
                  setShow(!show)
                  input.current?.focus()
                }
              }}
            />
            {model && !command && (
              <>
                <input
                  ref={file}
                  type="file"
                  hidden
                  accept=".txt,.md,.diff,.patch,.json,.csv"
                  onChange={(e) => {
                    const selected = e.target.files?.[0]
                    e.target.value = ''
                    if (selected) void handle(() => attach(selected))
                  }}
                />
                <IconButton
                  aria-label="Attach text file"
                  icon={PaperclipIcon}
                  size="small"
                  variant="invisible"
                  disabled={!!pending}
                  onClick={() => file.current?.click()}
                />
              </>
            )}
            {pending ? (
              <IconButton
                aria-label="Stop"
                variant="default"
                size="small"
                icon={SquareFillIcon}
                className="aiSend"
                onClick={stop}
              />
            ) : (
              <IconButton
                aria-label="Ask"
                icon={ArrowUpIcon}
                size="small"
                variant={canSend ? 'primary' : 'default'}
                className="aiSend"
                disabled={!canSend}
                onClick={send}
              />
            )}
          </div>
        </div>
        {first && <div className="aiStarters">{list}</div>}
      </div>
    </>
  )
}
