import 'fake-indexeddb/auto'
import {afterEach, expect, mock, setSystemTime, spyOn, test} from 'bun:test'
import {openChat} from './aiChat'
import {projectContext, type ChatSource} from './aiContext'
import {planChanges} from './aiActions'
import {sample} from './demo'
import * as github from './githubRead'
import type {ProjectRequest} from './projectTools'
import {currentViewRows} from './viewRows'
import {aiBaseURL, aiSession, configureAI, disconnectAI} from './aiSettings'
import * as project from './project'

const snapshot = '{"project":"Orbit","view":"Overview"}\n{"number":102,"title":"Resume a workspace"}'
const settings = {baseURL: 'https://example.org/v1', model: 'org/custom-model', keepChat: false, tools: true}
const question = 'What needs attention?'

afterEach(async () => {
  if (aiSession()) await disconnectAI()
  mock.restore()
})

function chunk(text: string, stop = false) {
  return (
    'data: ' +
    JSON.stringify({
      id: 'test',
      object: 'chat.completion.chunk',
      model: settings.model,
      choices: [{index: 0, delta: {content: text}, finish_reason: stop ? 'stop' : null}],
    }) +
    '\n\n'
  )
}

async function setup(handle: (r: Request) => Promise<Response> | Response, tools = false, keepChat = false) {
  spyOn(project, 'remember').mockImplementation(() => {})
  const server = Bun.serve({hostname: '127.0.0.1', port: 0, fetch: handle})
  const baseURL = server.url.origin + '/custom/v1'
  const config = {...settings, baseURL, keepChat}
  const database = 'test-' + crypto.randomUUID()
  await configureAI(config, 'fixture-key')
  const open = () => openChat(config, snapshot, database, tools)
  let chat = await open()
  return {
    get chat() {
      return chat
    },
    async reopen() {
      await chat.close()
      chat = await open()
    },
    close: async () => {
      await chat.close()
      if (keepChat) indexedDB.deleteDatabase(database)
      await server.stop(true)
    },
  }
}

function stream(data: unknown) {
  return new Response('data: ' + JSON.stringify({choices: [data]}) + '\n\ndata: [DONE]\n\n', {
    headers: {'Content-Type': 'text/event-stream'},
  })
}

function tool(name: string, args: object) {
  return {
    id: 'call_' + crypto.randomUUID(),
    type: 'function',
    function: {name, arguments: JSON.stringify(args)},
  }
}

async function agent(canManage = false, keepChat = false) {
  const p = sample()
  p.canUpdate = canManage
  const view = p.views[2]
  const config = {...settings, keepChat}
  spyOn(project, 'remember').mockImplementation(() => {})
  await configureAI(config, 'fixture-key')
  const send = spyOn(globalThis, 'fetch').mockRejectedValue(Error('Unexpected request'))
  const db = 'agent-' + crypto.randomUUID()
  const open = () => openChat(config, '', db, canManage, {base: project.keyFor(p)})
  let chat = await open()
  const {signal} = new AbortController()
  const progress: string[][] = []
  const input: ProjectRequest = {
    project: p,
    view,
    visible: [],
    live: false,
    progress: (a) => progress.push(a),
  }
  const review = mock<NonNullable<Parameters<typeof chat.ask>[3]>>((changes, scope) => {
    if (!scope) throw Error('Missing retrieval scope')
    planChanges(scope.project, view, scope, changes)
  })
  return {
    p,
    input,
    progress,
    review,
    get history() {
      return chat.history
    },
    get calls() {
      return send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))
    },
    respond(...rounds: (string | ReturnType<typeof tool>[])[]) {
      for (const round of rounds) {
        send.mockResolvedValueOnce(
          stream(
            typeof round === 'string'
              ? {index: 0, delta: {content: round}, finish_reason: 'stop'}
              : {
                  index: 0,
                  delta: {tool_calls: round.map((t, index) => ({...t, index}))},
                  finish_reason: 'tool_calls',
                },
          ),
        )
      }
    },
    ask(q: string, request = input, abort = signal) {
      const {view} = request
      return chat.ask(
        q,
        () => {},
        abort,
        review,
        {
          viewName: view.name,
          viewId: view.id,
          projectWide: true,
          text: projectContext(p, view).text,
          itemIds: [],
        },
        request,
      )
    },
    async reopen() {
      await chat.close()
      chat = await open()
    },
    async close() {
      await chat.close()
      if (keepChat) indexedDB.deleteDatabase(db)
    },
  }
}

test('a project agent chooses a skill, searches across views and follows relationships within one question', async () => {
  const app = await agent(false, true)
  const target = app.p.items[4]
  try {
    app.respond(
      [tool('load_skill', {name: 'ghpm-work'}), tool('get_project', {section: 'fields'})],
      [tool('search_project_items', {query: '#106'})],
      [tool('get_project_item', {row: 5})],
      [tool('group_project_items', {query: 'is:open', groupBy: 'Status'})],
      'Check OrbitLab/orbit-core#106.',
    )
    await app.ask('Which sync work should we plan?')
    const [first, skill, search, detail, grouped] = app.calls
    expect(app.calls).toHaveLength(5)
    const names = first.tools.map((t: {function: {name: string}}) => t.function.name)
    expect(names).toContain('search_project_items')
    expect(names).not.toContain('propose_project_changes')
    expect(names).not.toContain('read_project_text')
    expect(names).not.toContain('search_project_descriptions')
    expect(names).not.toContain('refresh_project')
    expect(JSON.stringify(first)).not.toContain(target.title)
    expect(skill.messages.filter((m: {role: string}) => m.role === 'tool')).toHaveLength(2)
    expect(JSON.stringify(skill)).toContain('Evaluate clarity')
    expect(JSON.stringify(search)).toContain(target.title)
    expect(JSON.parse(detail.messages.at(-1).content).relationships.length).toBeGreaterThan(0)
    expect(JSON.parse(grouped.messages.at(-1).content).total).toBeGreaterThan(0)
    expect(JSON.stringify(app.calls)).not.toMatch(
      /fixture-key|Keep local edits until|Acceptance criteria|item-4/,
    )
    const steps = app.progress.at(-1)
    expect(steps).toHaveLength(5)
    expect(app.history.at(-1)?.activity).toEqual(steps)
    await app.reopen()
    expect(app.history).toHaveLength(2)
    expect(app.history.at(-1)?.activity).toEqual(steps)
    app.respond('I can check again.')
    await app.ask('Anything else?', {...app.input, view: app.p.views[1]})
    const next = JSON.stringify(app.calls.at(-1))
    expect(next).toContain('Check OrbitLab/orbit-core#106.')
    expect(next).not.toMatch(/Evaluate clarity|tool_calls|tool_call_id|Unassigned/)
    expect(next).not.toContain(target.title)
    expect(next).toContain(app.p.views[1].name)
  } finally {
    await app.close()
  }
})

test('fresh GitHub data replaces the loaded project before search, including proposal targets', async () => {
  const app = await agent(true)
  const fresh = structuredClone(app.p)
  const item = fresh.items[0]
  item.title = 'Renamed on GitHub'
  fresh.items.reverse()
  const row = fresh.items.filter((i) => !i.archived).findIndex((i) => i.id === item.id) + 1
  const refresh = mock(async () => fresh)
  const changes = {updates: [{row, field: 'Status', value: 'In Progress'}], drafts: []}
  try {
    app.respond(
      [tool('refresh_project', {})],
      [tool('search_project_items', {query: '#102'})],
      [tool('propose_project_changes', changes)],
    )
    expect(await app.ask('Refresh and start #102', {...app.input, live: true, refresh})).toEqual(changes)
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(app.calls[0].tools)).toContain('refresh_project')
    expect(JSON.stringify(app.calls[0].messages)).not.toContain(item.title)
    expect(JSON.parse(app.calls[2].messages.at(-1).content).items).toMatchObject([{row, title: item.title}])
    expect(app.review.mock.calls[0][1]?.itemIds[row - 1]).toEqual(item.id)
    expect(item.values.status).toBe('todo')
  } finally {
    await app.close()
  }
})

test('a refresh reapplies the current filter and rejects table positions that moved', async () => {
  const app = await agent()
  const original = currentViewRows(app.p, app.input.view)
  const fresh = structuredClone(app.p)
  const [a, , b] = fresh.items
  b.assignees = a.assignees
  a.assignees = []
  const request = {
    ...app.input,
    visible: original.visibleItems,
    tableOrder: original.table?.order,
    live: true,
    refresh: async () => fresh,
  }
  try {
    app.respond(
      [tool('refresh_project', {})],
      [tool('search_project_items', {query: '', view: 'current'})],
      [tool('search_project_items', {query: 'row:1', view: 'current'})],
      'The ordering changed.',
    )
    await app.ask('Refresh the current view', request)
    const results = JSON.parse(app.calls[2].messages.at(-1).content)
    const ids = results.items.map((r: {number: number}) => r.number)
    expect(ids).toContain(a.number)
    expect(ids).not.toContain(b.number)
    expect(JSON.stringify(results)).not.toContain('tableRows')
    expect(app.calls[3].messages.at(-1).content).toContain('order is unchanged')
  } finally {
    await app.close()
  }
})

test('a refresh cannot switch viewers, reassign a retrieved handle, or restore lost write permission', async () => {
  const app = await agent(true)
  const other = structuredClone(app.p)
  other.viewer.id = 'different-account'
  other.items[0].title = 'OTHER ACCOUNT PRIVATE'
  const refresh = mock(async () => other)
  const request = {...app.input, live: true, refresh}
  const load = () => tool('refresh_project', {})
  const search = () => tool('search_project_items', {query: '#102'})
  try {
    app.respond([load()], [search()], 'Refresh unavailable.')
    await app.ask('Latest status?', request)
    expect(JSON.stringify(app.calls)).not.toContain('OTHER ACCOUNT PRIVATE')
    expect(JSON.stringify(app.calls[1].messages)).toContain('Could not refresh')
    app.respond([search()], [load()], 'I used loaded data.')
    await app.ask('What can we see?', request)
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(app.calls[5].messages)).toContain('before looking up items')
    refresh.mockResolvedValueOnce({...app.p, canUpdate: false})
    app.respond(
      [load()],
      [search()],
      [
        tool('propose_project_changes', {
          updates: [{row: 1, field: 'Status', value: 'In Progress'}],
          drafts: [],
        }),
      ],
    )
    await expect(app.ask('Refresh and start #102', request)).rejects.toThrow('cannot edit')
    expect(app.history.at(-1)?.role).toBe('user')
    expect(app.calls).toHaveLength(9)
  } finally {
    await app.close()
  }
})

test('cancelling during a live read discards the result and stops further calls', async () => {
  const app = await agent()
  const controller = new AbortController()
  const refresh = mock(async (signal: AbortSignal) => {
    expect(signal).toBe(controller.signal)
    controller.abort()
    return app.p
  })
  try {
    app.respond([tool('refresh_project', {})], 'Ready for a different question.')
    await expect(
      app.ask('Refresh', {...app.input, live: true, refresh}, controller.signal),
    ).rejects.toMatchObject({name: 'AbortError'})
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(app.calls).toHaveLength(1)
    await app.ask('Something else')
    expect(app.history.at(-1)?.text).toBe('Ready for a different question.')
    expect(JSON.stringify(app.calls.at(-1).messages)).not.toContain('tool_call_id')
  } finally {
    await app.close()
  }
})

test('authorized body searches only expose matching summaries until an item is read', async () => {
  const app = await agent()
  const [item, other] = app.p.items
  item.body = 'Resilience checklist. Validate local timestamps.'
  other.body = 'Keep this unrelated discussion out.'
  app.p.items.at(-1)!.body = item.body
  try {
    app.respond(
      [tool('search_project_descriptions', {text: 'resilience'})],
      [tool('read_project_text', {section: 'description', row: 1})],
      'Found #102.',
    )
    await app.ask('Which issue covers resilience?', {...app.input, readText: true})
    expect(JSON.parse(app.calls[1].messages.at(-1).content)).toMatchObject({total: 1, items: [{number: 102}]})
    expect(JSON.stringify(app.calls[1])).not.toContain('Validate local timestamps')
    expect(JSON.stringify(app.calls[2])).toContain('Validate local timestamps')
    expect(JSON.stringify(app.calls)).not.toContain(other.body)
    app.respond('I need permission again.')
    await app.ask('More?')
    expect(JSON.stringify(app.calls[3].tools)).not.toMatch(/search_project_descriptions|read_project_text/)
    expect(JSON.stringify(app.calls[3].messages)).not.toContain('Validate local timestamps')
  } finally {
    await app.close()
  }
})

test('reading discussion requires permission, a retrieved item and the same project, and does not leak into follow-ups', async () => {
  const app = await agent()
  const details = spyOn(github, 'readComments').mockResolvedValue([
    {id: 'private-comment-id', author: 'alex', body: 'Only here: comment text', createdAt: '2026-11-01'},
  ])
  const request = {...app.input, live: true, readText: true}
  const comments = () => tool('read_project_text', {row: 1, section: 'comments'})
  try {
    await expect(app.ask('Another project', {...request, project: {...app.p, id: 'other'}})).rejects.toThrow(
      'scope',
    )
    expect(app.calls).toHaveLength(0)
    app.respond([comments()], [tool('search_project_items', {query: '#102'})], [comments()], 'Confirmed.')
    await app.ask('Read the discussion', request)
    expect(details).toHaveBeenCalledTimes(1)
    expect(details).toHaveBeenCalledWith(app.p.items[0], expect.any(AbortSignal))
    expect(JSON.stringify(app.calls[1])).not.toContain('Only here: comment text')
    expect(JSON.stringify(app.calls[3])).toContain('Only here: comment text')
    expect(JSON.stringify(app.calls[3])).not.toContain('private-comment-id')
    app.respond('Next.')
    await app.ask('Next')
    expect(JSON.stringify(app.calls.at(-1).messages)).not.toContain('Only here: comment text')
    expect(
      app.calls.at(-1).tools.some((t: {function: {name: string}}) => t.function.name === 'read_project_text'),
    ).toBeFalse()
  } finally {
    await app.close()
  }
})

test('project edits bind to the retrieved row only, never mutate on request, and do not carry over to another question', async () => {
  const app = await agent(true, true)
  const before = structuredClone(app.p)
  const changes = {updates: [{row: 1, field: 'Status', value: 'In Progress'}], drafts: []}
  try {
    app.respond([tool('search_project_items', {query: '#102'})], [tool('propose_project_changes', changes)])
    expect(await app.ask('Start #102')).toEqual(changes)
    expect(app.review).toHaveBeenCalledTimes(1)
    expect(app.history.at(-1)?.role).toBe('proposal')
    expect(app.p).toEqual(before)
    app.respond([tool('propose_project_changes', changes)], 'I will look it up again.')
    await expect(app.ask('Change my priority')).rejects.toThrow('retrieved')
    expect(app.p).toEqual(before)
    expect(app.calls).toHaveLength(3)
    await app.reopen()
    expect(app.history.at(-1)?.role).toBe('user')
    await app.ask('Change my priority')
    expect(app.history.at(-1)?.text).toBe('I will look it up again.')
    expect(app.history.map((line) => line.role)).toEqual(['user', 'proposal', 'user', 'assistant'])
    expect(JSON.stringify(app.calls.at(-1).messages)).not.toContain('Only items retrieved for this question')
  } finally {
    await app.close()
  }
})

test('explicit planning commands still use project tools without staging changes', async () => {
  const app = await agent(true)
  try {
    app.respond([tool('search_project_items', {query: '#106'})], 'Plan ready.')
    await app.ask('/ghpm-work #106')
    const [initial, next] = app.calls
    expect(initial.messages[0].content).toContain('Evaluate clarity')
    expect(JSON.stringify(initial.tools)).toContain('search_project_items')
    expect(JSON.stringify(initial.tools)).not.toContain('propose_project_changes')
    expect(JSON.stringify(next.messages)).toContain(app.p.items[4].title)
    expect(app.review).not.toHaveBeenCalled()
    app.respond('Done.')
    await app.ask('What else?')
    expect(JSON.stringify(app.calls.at(-1).tools)).toContain('propose_project_changes')
    expect(JSON.stringify(app.calls.at(-1).messages)).not.toContain('Evaluate clarity')
  } finally {
    await app.close()
  }
})

test('ghpm uses the selected planning guide for one turn without tools, credentials or shell workflows', async () => {
  const calls: {messages: {role: string; content: string}[]; tools?: unknown[]}[] = []
  const app = await setup(async (request) => {
    calls.push(await request.json())
    return stream({index: 0, delta: {content: 'Ready for review.'}, finish_reason: 'stop'})
  }, true)
  const ask = (text: string) => app.chat.ask(text, () => {}, new AbortController().signal)
  try {
    for (const cmd of ['init', 'status', 'view']) {
      await expect(ask('/ghpm-' + cmd)).rejects.toThrow('locally')
    }
    expect(calls).toHaveLength(0)
    await ask('/ghpm-suggest two hours')
    await ask('/ghpm-work #102')
    await ask('/ghpm-issue Support offline resume')
    await ask('Move #102 to Done')
    expect(calls).toHaveLength(4)
    const systems = calls.map((c) => c.messages[0].content)
    expect(systems[0]).toContain('Proximity')
    expect(systems[1]).toContain('Evaluate clarity')
    expect(systems[1]).toContain('Draft a plan')
    expect(systems[1]).not.toContain('Proximity')
    expect(systems[2]).toContain('Title and body')
    expect(systems[2]).not.toContain('Draft a plan')
    expect(systems[3]).not.toContain('Title and body')
    for (const call of calls.slice(0, 3)) {
      expect(call.tools).toBeUndefined()
      expect(JSON.stringify(call)).not.toMatch(/fixture-key|gh issue |gh api |\.ghpm\/sessions/)
    }
    expect(calls[3].tools).toHaveLength(1)
  } finally {
    await app.close()
  }
})

for (const reason of ['length', 'stop']) {
  test(
    'retry makes one new request after ' + (reason === 'length' ? 'truncated text' : 'blank text'),
    async () => {
      const requests: {role: string; content: unknown}[][] = []
      const app = await setup(
        async (request) => {
          requests.push((await request.json()).messages)
          if (requests.length === 1)
            return stream({
              index: 0,
              delta: {content: reason === 'length' ? 'Partial' : ' '},
              finish_reason: reason,
            })
          return stream({index: 0, delta: {content: 'Complete'}, finish_reason: 'stop'})
        },
        false,
        true,
      )
      const ask = () => app.chat.ask(question, () => {}, new AbortController().signal)
      try {
        await expect(ask()).rejects.toThrow(reason === 'length' ? 'cut off' : 'No complete answer')
        expect(requests).toHaveLength(1)
        if (reason === 'length') await app.reopen()
        await ask()
        expect(requests).toHaveLength(2)
        expect(requests[1]).toEqual(requests[0])
        await app.reopen()
        expect(app.chat.history.map((line) => line.text)).toEqual([question, 'Complete'])
        await app.chat.ask('Follow-up', () => {}, new AbortController().signal)
        expect(requests[2]).toEqual([
          ...requests[0],
          {role: 'assistant', content: 'Complete'},
          {role: 'user', content: 'Follow-up'},
        ])
      } finally {
        await app.close()
      }
    },
  )
}

test('closing a streaming chat waits for cancellation before reopening the same history', async () => {
  const controller = new AbortController()
  let calls = 0
  const app = await setup(
    (request) => {
      if (++calls > 1) return stream({index: 0, delta: {content: 'Resumed'}, finish_reason: 'stop'})
      return new Response(
        new ReadableStream({
          start(out) {
            out.enqueue(new TextEncoder().encode(chunk('Partial')))
            request.signal.addEventListener('abort', () => out.close())
          },
        }),
        {headers: {'Content-Type': 'text/event-stream'}},
      )
    },
    false,
    true,
  )
  try {
    let closing: Promise<void> | undefined
    const ask = app.chat.ask(
      question,
      (text) => {
        if (!text || controller.signal.aborted) return
        controller.abort()
        closing = app.reopen()
      },
      controller.signal,
    )
    await expect(ask).rejects.toThrow()
    expect(closing).toBeDefined()
    await closing
    expect(app.chat.readOnly).toBeFalse()
    expect(calls).toBe(1)
    await app.chat.ask(question, () => {}, new AbortController().signal)
    expect(app.chat.history.map((line) => line.text)).toEqual([question, 'Resumed'])
  } finally {
    await app.close()
  }
})

for (const count of [1, 2]) {
  test(
    'rejected calls never produce a successful tool result or review in saved history, count=' + count,
    async () => {
      const requests: string[] = []
      const app = await setup(
        async (request) => {
          requests.push(await request.text())
          if (requests.length > 1) return stream({index: 0, delta: {content: 'OK'}, finish_reason: 'stop'})
          const tool_calls = Array.from({length: count}, (_, index) => ({
            id: 'call_' + index,
            index,
            type: 'function',
            function: {
              name: 'propose_project_changes',
              arguments: JSON.stringify({updates: [{row: 2, field: 'Status', value: 'Todo'}], drafts: []}),
            },
          }))
          return stream({index: 0, delta: {tool_calls}, finish_reason: 'tool_calls'})
        },
        true,
        true,
      )
      try {
        const validate = mock(() => {
          throw Error('Local validation failure')
        })
        const {signal} = new AbortController()
        await expect(app.chat.ask(question, () => {}, signal, validate)).rejects.toThrow(
          count === 1 ? 'Local validation failure' : 'invalid change',
        )
        expect(validate).toHaveBeenCalledTimes(count === 1 ? 1 : 0)
        expect(app.chat.history).toEqual([{role: 'user', text: question}])
        await app.reopen()
        expect(app.chat.history).toEqual([{role: 'user', text: question}])
        await app.chat.ask('Why?', () => {}, signal)
        expect(requests[1]).not.toContain('Local validation failure')
        expect(requests[1]).not.toContain('Submitted one batch for review')
      } finally {
        await app.close()
      }
    },
  )
}

test('Pi Durable streams the configured model and retains context for a follow-up', async () => {
  const requests: Request[] = []
  const {chat, close} = await setup((r) => {
    requests.push(r.clone())
    return new Response(
      new ReadableStream({
        async start(controller) {
          const encode = new TextEncoder()
          controller.enqueue(encode.encode(chunk('Issue #102')))
          await Bun.sleep(200)
          controller.enqueue(encode.encode(chunk(' is open.', true) + 'data: [DONE]\n\n'))
          controller.close()
        },
      }),
      {headers: {'Content-Type': 'text/event-stream'}},
    )
  })
  try {
    const parts: string[] = []
    const {signal} = new AbortController()
    await chat.ask(question, (text) => parts.push(text), signal)
    expect(chat.history.at(-1)?.text).toBe('Issue #102 is open.')
    expect(parts).toContain('Issue #102')
    await chat.ask('Why?', () => {}, signal)
    expect(requests).toHaveLength(2)
    const [first, second] = requests
    expect(new URL(first.url).pathname).toBe('/custom/v1/chat/completions')
    expect(first.headers.get('Authorization')).toBe('Bearer fixture-key')
    const data = await first.json()
    expect(data.model).toBe(settings.model)
    expect(data.stream).toBe(true)
    expect(JSON.stringify(data.messages)).toContain('Orbit')
    expect(JSON.stringify(data.messages)).toContain(question)
    expect(JSON.stringify(data)).not.toContain('fixture-key')
    expect(data.tools).toBeUndefined()
    const again = await second.text()
    expect(again).toContain('Issue #102 is open.')
    expect(again).toContain('Why?')
    expect(again.split('Orbit')).toHaveLength(2)
  } finally {
    await close()
  }
})

test('a follow-up after midnight uses the new local date without losing the project context', async () => {
  const turns: string[] = []
  const {chat, close} = await setup(async (r) => {
    turns.push(await r.text())
    return new Response(chunk('Open', true) + 'data: [DONE]\n\n', {
      headers: {'Content-Type': 'text/event-stream'},
    })
  })
  try {
    const {signal} = new AbortController()
    setSystemTime(new Date(2026, 2, 8, 23, 58))
    await chat.ask('What is due today?', () => {}, signal)
    setSystemTime(new Date(2026, 2, 9, 0, 1))
    await chat.ask('What about now?', () => {}, signal)
    expect(turns[0]).toContain('Today is 2026-03-08')
    expect(turns[1]).toContain('Today is 2026-03-09')
    expect(turns[1]).not.toContain('Today is 2026-03-08')
    expect(turns[1]).toContain('Orbit')
  } finally {
    setSystemTime()
    await close()
  }
})

test('provider errors are actionable and never display raw error bodies', async () => {
  let calls = 0
  const {chat, close} = await setup(() => {
    calls++
    return new Response('echoed fixture-key', {status: 401})
  })
  try {
    await expect(chat.ask(question, () => {}, new AbortController().signal)).rejects.toThrow(
      'Access denied. Check your API key and model permissions.',
    )
    expect(calls).toBe(1)
    expect(JSON.stringify(chat.history)).not.toContain('fixture-key')
  } finally {
    await close()
  }
})

test('the Pi tool stages a single reviewable batch without executing project writes', async () => {
  const changes = {updates: [{row: 1, field: 'Status', value: 'In Progress'}], drafts: []}
  const name = 'propose_project_changes'
  const tool = {
    id: 'call_test',
    index: 0,
    type: 'function',
    function: {name, arguments: JSON.stringify(changes)},
  }
  const data = {choices: [{index: 0, delta: {tool_calls: [tool]}, finish_reason: 'tool_calls'}]}
  const calls: string[] = []
  const {chat, close} = await setup(async (r) => {
    calls.push(await r.text())
    return new Response('data: ' + JSON.stringify(data) + '\n\ndata: [DONE]\n\n', {
      headers: {'Content-Type': 'text/event-stream'},
    })
  }, true)
  try {
    const result = await chat.ask('Start #102', () => {}, new AbortController().signal)
    expect(result).toEqual(changes)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain('Plan an iteration')
    expect(JSON.parse(calls[0]).tools.map((t: {function: {name: string}}) => t.function.name)).toEqual([name])
    expect(chat.history.at(-1)?.role).toBe('proposal')
  } finally {
    await close()
  }
})

test('stopping a request cancels the stream and retry does not duplicate the question', async () => {
  const controller = new AbortController()
  const requests: string[] = []
  const {chat, close} = await setup(async (r) => {
    requests.push(await r.text())
    if (requests.length === 1) {
      controller.abort()
      return new Response('aborted')
    }
    return new Response(chunk('Retry worked.', true) + 'data: [DONE]\n\n', {
      headers: {'Content-Type': 'text/event-stream'},
    })
  })
  try {
    await expect(chat.ask(question, () => {}, controller.signal)).rejects.toThrow()
    await chat.ask(question, () => {}, new AbortController().signal)
    expect(requests).toHaveLength(2)
    expect(requests[1].split(question)).toHaveLength(2)
    expect(chat.history.at(-1)?.text).toBe('Retry worked.')
  } finally {
    await close()
  }
})

test('settings normalize paths, require a safe endpoint and save only non-secret choices', async () => {
  const save = spyOn(project, 'remember').mockImplementation(() => {})
  await configureAI({...settings, baseURL: ' https://example.org/v1/chat/completions/ '}, 'fixture-key')
  expect(save).toHaveBeenCalledWith('desk:ai', settings)
  expect(aiSession()).toEqual({...settings, hasKey: true})
  await configureAI({...settings, model: 'other'}, '')
  expect(aiSession()?.hasKey).toBeTrue()
  await configureAI({...settings, baseURL: 'http://[::1]:8888/v1/'}, '')
  expect(aiSession()?.hasKey).toBeFalse()
  for (const base of [
    'http://example.org',
    'https://user:key@example.org',
    'https://example.org?key=1',
    'file:///tmp',
    'http://localhost.example.org',
    'https://example.org#token',
    'not a URL',
  ])
    expect(() => aiBaseURL(base)).toThrow()
  await expect(configureAI({...settings, model: ' '}, '')).rejects.toThrow('model ID')
  await expect(configureAI(settings, 'bad\nkey')).rejects.toThrow('API key')
  await disconnectAI()
  expect(aiSession()).toBeUndefined()
})

test('durable history is resumable only with matching settings, permissions, data and row identities', async () => {
  spyOn(project, 'remember').mockImplementation(() => {})
  const requests: string[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      requests.push(await request.text())
      return new Response(chunk('Project summary.', true) + 'data: [DONE]\n\n', {
        headers: {'Content-Type': 'text/event-stream'},
      })
    },
  })
  const config = {...settings, baseURL: server.url.origin, keepChat: true}
  const database = 'project-desk-' + crypto.randomUUID()
  const selection = 'local-only-item-id'
  const {signal} = new AbortController()
  await configureAI(config, 'fixture-key')
  try {
    const first = await openChat(config, snapshot, database, true, selection)
    await first.ask(question, () => {}, signal)
    await first.close()
    expect(requests[0]).not.toContain(selection)
    expect(requests[0]).not.toContain('fixture-key')
    const resumed = await openChat(config, snapshot, database, true, selection)
    expect(resumed.readOnly).toBeFalse()
    expect(resumed.history.map((m) => m.text)).toEqual([question, 'Project summary.'])
    await resumed.ask('What next?', () => {}, signal)
    await resumed.close()
    expect(requests[1]).toContain('Project summary.')
    expect(requests[1]).not.toContain(selection)
    for (const change of [
      {model: 'different'},
      {baseURL: 'https://other.example.org'},
      {canManage: false},
      {data: 'new snapshot'},
      {ids: 'different rows'},
    ]) {
      const saved = await openChat(
        {...config, ...change},
        change.data ?? snapshot,
        database,
        change.canManage ?? true,
        change.ids ?? selection,
      )
      try {
        expect(saved.history).toHaveLength(4)
        expect(saved.readOnly).toBeTrue()
        await expect(saved.ask('Follow up', () => {}, signal)).rejects.toThrow('Start a new chat')
      } finally {
        await saved.close()
      }
    }
    expect(requests).toHaveLength(2)
  } finally {
    indexedDB.deleteDatabase(database)
    await server.stop(true)
  }
})

const projectChat = {base: 'desk:viewer:project'}
const overview: ChatSource = {
  viewId: 'overview-id',
  viewName: 'Overview',
  itemIds: ['first-id'],
  text: snapshot,
}
const board: ChatSource = {
  viewId: 'board-id',
  viewName: 'Board',
  itemIds: ['second-id'],
  text: '{"project":"Orbit","view":"Board"}\n{"number":102,"title":"Check the mobile build"}',
}

test('a saved chat follows the view, preserves citations and replays only the current snapshot', async () => {
  spyOn(project, 'remember').mockImplementation(() => {})
  const config = {...settings, keepChat: true}
  await configureAI(config, 'fixture-key')
  const db = 'chat-' + crypto.randomUUID()
  const {signal} = new AbortController()
  const send = spyOn(globalThis, 'fetch').mockRejectedValue(Error('Unexpected request'))
  for (let i = 0; i < 3; i++)
    send.mockResolvedValueOnce(stream({index: 0, delta: {content: 'Check #102.'}, finish_reason: 'stop'}))
  // Create the same first entry as the v0.2.0 client.
  const previous = JSON.stringify([projectChat.base, overview.viewId, overview.itemIds])
  let chat = await openChat(config, snapshot, db, true, previous)
  try {
    await chat.ask(question, () => {}, signal)
    await chat.close()
    chat = await openChat(config, board.text, db, true, projectChat)
    expect(chat.readOnly).toBeFalse()
    expect(chat.history[1].source).toEqual(overview)
    expect(send).toHaveBeenCalledTimes(1)
    await chat.ask('And this view?', () => {}, signal, undefined, board)
    const body = String(send.mock.calls[1][1]?.body)
    const messages = JSON.parse(body).messages
    expect(messages.map((m: {role: string}) => m.role)).toEqual(['system', 'user', 'assistant', 'user'])
    expect(body).toContain(question)
    expect(body).toContain('Check #102.')
    expect(body).toContain('And this view?')
    expect(body.split('Check the mobile build')).toHaveLength(2)
    expect(body).not.toMatch(/Resume a workspace|desk:viewer|first-id|second-id|board-id/)
    await chat.close()
    chat = await openChat(config, snapshot, db, true, projectChat)
    expect(chat.history.map((m) => m.source)).toEqual([overview, overview, board, board])
    await chat.ask('What about now?', () => {}, signal, undefined, overview)
    const restored = String(send.mock.calls[2][1]?.body)
    expect(restored).toContain('Resume a workspace')
    expect(restored).toContain('And this view?')
    expect(restored).not.toContain('Check the mobile build')
    for (const target of [
      {base: 'desk:other:project'},
      {base: 'desk:viewer:other'},
      {...projectChat, itemId: 'second-id'},
    ]) {
      await chat.close()
      chat = await openChat(config, snapshot, db, true, target)
      expect(chat.readOnly).toBeTrue()
      await expect(chat.ask(question, () => {}, signal, undefined, overview)).rejects.toThrow(
        'Start a new chat',
      )
    }
    expect(send).toHaveBeenCalledTimes(3)
  } finally {
    await chat.close()
    indexedDB.deleteDatabase(db)
  }
})

test('an item chat follows visibility without carrying edit tools into a hidden view', async () => {
  spyOn(project, 'remember').mockImplementation(() => {})
  const config = {...settings, keepChat: true}
  await configureAI(config, 'fixture-key')
  const db = 'item-' + crypto.randomUUID()
  const {signal} = new AbortController()
  const send = spyOn(globalThis, 'fetch').mockRejectedValue(Error('Unexpected request'))
  for (let i = 0; i < 3; i++)
    send.mockResolvedValueOnce(stream({index: 0, delta: {content: 'Check #102.'}, finish_reason: 'stop'}))
  const subject = {...projectChat, itemId: overview.itemIds[0]}
  const hidden = {...overview, viewId: 'unassigned', viewName: 'Unassigned', offscreen: true}
  let chat = await openChat(config, snapshot, db, true, subject)
  try {
    await chat.ask(question, () => {}, signal, undefined, hidden)
    await chat.close()
    chat = await openChat(config, snapshot, db, true, subject)
    expect(chat.readOnly).toBeFalse()
    await chat.ask('What can I change?', () => {}, signal, undefined, overview)
    await chat.ask('And now?', () => {}, signal, undefined, hidden)
    const requests = send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))
    expect(requests[0].tools).toBeUndefined()
    expect(requests[1].tools.map((t: {function: {name: string}}) => t.function.name)).toEqual([
      'propose_project_changes',
    ])
    expect(requests[2].tools).toBeUndefined()
    expect(JSON.stringify(requests[2].messages)).toContain(question)
    await chat.close()
    chat = await openChat(config, snapshot, db, false, subject)
    expect(chat.readOnly).toBeTrue()
  } finally {
    await chat.close()
    indexedDB.deleteDatabase(db)
  }
})

test('a v0.3 collapsed sub-issue keeps its original no-edit scope across upgrades', async () => {
  spyOn(project, 'remember').mockImplementation(() => {})
  const config = {...settings, keepChat: true}
  await configureAI(config, 'fixture-key')
  const db = 'collapsed-' + crypto.randomUUID()
  const {signal} = new AbortController()
  const send = spyOn(globalThis, 'fetch').mockRejectedValue(Error('Unexpected request'))
  for (let i = 0; i < 2; i++)
    send.mockResolvedValueOnce(stream({index: 0, delta: {content: 'Check #122.'}, finish_reason: 'stop'}))
  const subject = {...projectChat, itemId: 'child'}
  const old = {
    ...overview,
    itemIds: ['child'],
    selected: 'child',
    text: '{"layout":"TABLE_LAYOUT","total":1}\n{"row":1,"number":122}',
  }
  let chat = await openChat(config, old.text, db, false, subject)
  try {
    await chat.ask(question, () => {}, signal, undefined, old)
    await chat.close()
    chat = await openChat(config, old.text, db, true, subject)
    expect(chat.readOnly).toBeFalse()
    expect(chat.canManage).toBeFalse()
    await chat.ask('And after expanding?', () => {}, signal, undefined, {...old, offscreen: false})
    expect(JSON.parse(String(send.mock.calls[1][1]?.body)).tools).toBeUndefined()
    await chat.close()
    chat = await openChat(config, old.text, db, true, subject)
    expect(chat.readOnly).toBeFalse()
    expect(chat.history).toHaveLength(4)
    await chat.close()
    chat = await openChat(config, old.text, db, true, {...subject, base: 'other'})
    expect(chat.readOnly).toBeTrue()
  } finally {
    await chat.close()
    indexedDB.deleteDatabase(db)
  }
})

test('retry on a new view reuses the unanswered question and saves the new source', async () => {
  spyOn(project, 'remember').mockImplementation(() => {})
  const send = spyOn(globalThis, 'fetch')
    .mockRejectedValue(Error('Unexpected request'))
    .mockResolvedValueOnce(stream({index: 0, delta: {content: 'Cut short'}, finish_reason: 'length'}))
    .mockResolvedValueOnce(stream({index: 0, delta: {content: 'Success'}, finish_reason: 'stop'}))
  const config = {...settings, keepChat: true, tools: false}
  await configureAI(config, 'fixture-key')
  const db = 'retry-' + crypto.randomUUID()
  const {signal} = new AbortController()
  const open = () => openChat(config, snapshot, db, false, projectChat)
  let chat = await open()
  try {
    await expect(chat.ask(question, () => {}, signal, undefined, overview)).rejects.toThrow('cut off')
    await chat.close()
    chat = await open()
    await chat.ask(question, () => {}, signal, undefined, board)
    const body = String(send.mock.calls[1][1]?.body)
    expect(body.split(question)).toHaveLength(2)
    expect(body.split('Check the mobile build')).toHaveLength(2)
    expect(body).not.toMatch(/Cut short|Resume a workspace/)
    await chat.close()
    chat = await open()
    expect(chat.history.map((m) => m.text)).toEqual([question, 'Success'])
    expect(chat.history.map((m) => m.source)).toEqual([board, board])
    expect(send).toHaveBeenCalledTimes(2)
  } finally {
    await chat.close()
    indexedDB.deleteDatabase(db)
  }
})

test('a mixed answer keeps its citation after approval is offered without replaying the old operation', async () => {
  spyOn(project, 'remember').mockImplementation(() => {})
  const config = {...settings, keepChat: true}
  await configureAI(config, 'fixture-key')
  const db = 'proposal-' + crypto.randomUUID()
  const changes = {updates: [{row: 1, field: 'Status', value: 'DraftOnlyValue'}], drafts: []}
  const tool = {
    id: 'old-call-id',
    index: 0,
    type: 'function',
    function: {name: 'propose_project_changes', arguments: JSON.stringify(changes)},
  }
  const send = spyOn(globalThis, 'fetch')
    .mockRejectedValue(Error('Unexpected request'))
    .mockResolvedValueOnce(
      stream({
        index: 0,
        delta: {content: 'I recommend #102.', tool_calls: [tool]},
        finish_reason: 'tool_calls',
      }),
    )
    .mockResolvedValueOnce(stream({index: 0, delta: {content: 'New view.'}, finish_reason: 'stop'}))
  const {signal} = new AbortController()
  let chat = await openChat(config, snapshot, db, true, projectChat)
  try {
    expect(await chat.ask('Can you move it?', () => {}, signal, undefined, overview)).toEqual(changes)
    const proposal = {role: 'proposal', text: 'I recommend #102.', source: overview} as const
    expect(chat.history.at(-1)).toEqual(proposal)
    await chat.close()
    chat = await openChat(config, board.text, db, true, projectChat)
    expect(chat.history.at(-1)).toEqual(proposal)
    await chat.ask('What about this view?', () => {}, signal, undefined, board)
    const body = String(send.mock.calls[1][1]?.body)
    expect(body).toContain('I recommend #102.')
    expect(body).toContain('Submitted one batch for review')
    expect(body).not.toMatch(/DraftOnlyValue|old-call-id|Resume a workspace|tool_calls/)
  } finally {
    await chat.close()
    indexedDB.deleteDatabase(db)
  }
})
