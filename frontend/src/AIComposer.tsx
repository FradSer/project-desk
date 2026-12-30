import {useEffect, useLayoutEffect, useRef, useState} from 'react'
import {Button, IconButton} from '@primer/react'
import {
  ArrowUpIcon,
  BookIcon,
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
import type {useThreads} from './aiThreads'
import {useDesk} from './desk'
import {ghpmCommand, ghpmSkills, type GhpmCommand} from './ghpm'
import {GhpmReport} from './GhpmReport'
import {remember, stored} from './project'

type Skill = {name: string; prompt: string}
const commandIcons = {
  'ghpm-init': ProjectIcon,
  'ghpm-status': PulseIcon,
  'ghpm-view': TableIcon,
  'ghpm-suggest': LightBulbIcon,
  'ghpm-issue': IssueOpenedIcon,
  'ghpm-work': TasklistIcon,
}
const commands = ghpmSkills.map((s) => ({...s, prompt: '/' + s.id + ' ', icon: commandIcons[s.id]}))
const skills = [
  {
    name: 'Summarize',
    icon: PulseIcon,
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
    icon: CommentIcon,
    prompt: 'Draft a concise comment for this item with a specific next step. Return only the comment.',
  },
  {
    name: 'Draft status update',
    icon: NoteIcon,
    prompt: 'Draft a short project status update covering progress, risks and next steps.',
  },
  {
    name: 'Break down work',
    icon: TasklistIcon,
    prompt: 'Break this work into project drafts with acceptance criteria. Propose them for review.',
  },
]

type Chat = ReturnType<typeof useThreads>
export function AIComposer({chat, model}: {chat: Chat; model?: string}) {
  const {base, prompt, setNotice, setModal} = useDesk()
  const key = base + ':skills'
  const [custom, setCustom] = useState(() => stored<Skill[]>(key, []))
  const [show, setShow] = useState(false)
  const [index, setIndex] = useState(0)
  const [report, setReport] = useState<GhpmCommand>()
  const input = useRef<HTMLTextAreaElement>(null)
  const {thread, update, ask, stop, canManage, canComment} = chat
  const {question = '', pending, lines} = thread
  const command = ghpmCommand(question)
  const slash = question.startsWith('/') && !command
  const choosing = slash || show
  const query = slash ? question.slice(1).trim().toLowerCase() : ''
  const choices: (Skill & {icon: typeof BookIcon; id?: string})[] = [
    ...commands.filter((s) => s.local || model),
    ...(model
      ? skills.filter((s) => (canManage || s.icon !== TasklistIcon) && (canComment || s.icon !== CommentIcon))
      : []),
    ...(model ? custom.map((s) => ({...s, icon: BookIcon})) : []),
  ]
  const matches = choices.filter((s) => s.name.toLowerCase().includes(query) || s.id?.includes(query))
  const first = !lines?.length && !pending && !question && !report
  const options = choosing ? matches : first ? matches.slice(0, 4) : []
  const last = lines?.filter((line) => line.role === 'user').at(-1)?.text
  const reusable = slash ? last : question.trim() || last
  const canSave =
    model && reusable && !ghpmCommand(reusable) && ![...skills, ...custom].some((s) => s.prompt === reusable)
  const canSend =
    !choosing &&
    !!question.trim() &&
    (model || command?.local) &&
    !(command?.id === 'ghpm-issue' && !command.argument)
  function send() {
    if (!canSend) return
    if (command?.local) {
      choose('')
      setReport(command)
    } else {
      void ask(matches.find((s) => s.prompt === question.trim())?.name)
    }
  }

  useEffect(() => {
    input.current?.focus({preventScroll: true})
  }, [thread.id])
  useLayoutEffect(() => {
    const el = input.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = el.scrollHeight + 'px'
  }, [question])
  useEffect(() => {
    if (choosing) document.getElementById('ai-skill-' + index)?.scrollIntoView({block: 'nearest'})
  }, [index, choosing])

  function choose(text: string) {
    setReport(undefined)
    update({question: text})
    setShow(false)
    setIndex(0)
    input.current?.focus()
  }
  function save(next: Skill[]) {
    remember(key, next)
    setCustom(next)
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
        save([...custom, {name, prompt: text}])
        setNotice('Skill saved. Type / to use it.')
        setShow(false)
      },
    })
  }
  return (
    <>
      {report && !choosing && (
        <GhpmReport command={report} close={() => setReport(undefined)} restart={chat.start} />
      )}
      {(first || choosing) && (
        <div className="aiSkills">
          {choosing && <div className="hint">Skills</div>}
          {options.map(({name, prompt: text, icon: Icon, id}, i) => (
            <div className="pp-row" key={text + name}>
              <button
                className="choice grow"
                id={'ai-skill-' + i}
                aria-pressed={choosing && index === i}
                title={text}
                onClick={() => choose(text)}
              >
                <Icon />
                <span className="truncate grow">{name}</span>
                {id && <span className="caption">/{id}</span>}
              </button>
              {Icon === BookIcon && (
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
                      accept: () => save(custom.filter((s) => s.name !== name)),
                    })
                  }
                />
              )}
            </div>
          ))}
          {choosing && !matches.length && <div className="hint">No matching skills</div>}
          {choosing && canSave && (
            <button className="choice" onClick={() => add(reusable)}>
              <PlusIcon />
              Save prompt as skill
            </button>
          )}
        </div>
      )}
      <div className="aiComposer">
        {command && <div className="caption">{command.hint}</div>}
        <textarea
          ref={input}
          rows={2}
          className="bare"
          value={question}
          aria-label="Ask AI"
          readOnly={!!pending}
          placeholder={
            pending
              ? ''
              : !model
                ? 'Type / for local skills…'
                : lines?.length
                  ? 'Ask a follow-up…'
                  : 'Ask about this project or type / for skills…'
          }
          maxLength={4000}
          onChange={(e) => {
            choose(e.target.value)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || pending) return
            if (choosing && e.key === 'Escape') {
              e.stopPropagation()
              choose(slash ? '' : question)
            } else if (choosing && options.length && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
              e.preventDefault()
              setIndex((index + (e.key === 'ArrowUp' ? -1 : 1) + options.length) % options.length)
            } else if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              if (!choosing) void send()
              else if (options[index]) choose(options[index].prompt)
            }
          }}
        />
        <div className="pp-row">
          <Button
            leadingVisual={ZapIcon}
            size="small"
            variant="invisible"
            disabled={!!pending}
            aria-expanded={choosing}
            onClick={() => {
              if (slash) choose('')
              else {
                setIndex(0)
                setShow(!show)
                input.current?.focus()
              }
            }}
          >
            Skills
          </Button>
          {command?.local || !model ? (
            <span className="caption grow">On device</span>
          ) : (
            <button
              type="button"
              className="textLink caption grow truncate"
              title="Change model"
              aria-label={'Change model, ' + model}
              disabled={!!pending}
              onClick={() => setModal({type: 'aiSettings'})}
            >
              {model}
            </button>
          )}
          {pending ? (
            <Button size="small" leadingVisual={SquareFillIcon} onClick={stop}>
              Stop
            </Button>
          ) : (
            <IconButton
              aria-label="Ask"
              icon={ArrowUpIcon}
              size="small"
              variant="primary"
              disabled={!canSend}
              onClick={send}
            />
          )}
        </div>
      </div>
    </>
  )
}
