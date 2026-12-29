import {createContext, useContext, useEffect, useMemo, useRef, useState} from 'react'
import type {Field, Item, Layout, StatusUpdate, View} from './model'
import {
  blankView,
  keyFor,
  localId,
  localSettings,
  mergeView,
  patchView,
  remember,
  stored,
  type LocalView,
  type ViewDraft,
} from './project'
import {displayValues, exportTSV, filterItems, sortItems} from './filters'
import {viewRows} from './viewRows'
import {changeMembership, editContent, getItem, renameField, updateFieldViews, type AddContext} from './actions'
import {Desktop} from './mygo'
import {aiSession} from './aiSettings'
import * as api from './githubWrite'
import {native, useProject} from './workspace'
import type {Anchor, Prompt} from './ui'

type Page = 'project' | 'insights' | 'workflows' | 'settings' | 'archive'
export type Modal =
  | {type: 'connection' | 'quick' | 'keys' | 'newProject' | 'copy' | 'template'}
  | {type: 'field'; field?: Field}
  | {type: 'add'; context: AddContext}
  | {type: 'convert'; item: Item}
  | {type: 'aiSettings'; ask?: boolean}
  | {type: 'aiReview'}
  | {type: 'update'; status?: StatusUpdate; draft?: string}
  | {type: 'prompt'; prompt: Prompt}
export type Picker = {anchor: Anchor; ids: string[]; field: Field}
const defaultRows = {expanded: new Set<string>(), collapsed: new Set<string>()}

export function useDeskState() {
  const session = useProject()
  const {p, commit, handle, live, setNotice} = session
  const base = keyFor(p)
  const [page, setPage] = useState<Page>('project')
  const [active, setActive] = useState(() => stored(base + ':last', p.views[0].id))
  const [drafts, setDrafts] = useState<Record<string, ViewDraft>>({})
  const [modal, setModal] = useState<Modal>()
  const [aiOpen, setAIOpen] = useState(false)
  const [panel, showPanel] = useState<{id: string; comment?: string}>()
  const drawer = panel?.id
  function setDrawer(id?: string, comment?: string) {
    showPanel(id ? {id, comment} : undefined)
  }
  const [picker, setPicker] = useState<Picker>()
  const [chart, setChart] = useState<View>()
  const [selected, setSelected] = useState<string[]>([])
  const [slice, setSlice] = useState<string>()
  const [archiveFilter, setArchiveFilter] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const quickAdd = useRef<HTMLInputElement>(null)
  const archive = page === 'archive'
  const original = p.views.find((v) => v.id === active) ?? p.views[0]
  const draft = drafts[original.id]
  const view = useMemo(() => mergeView(original, draft), [original, draft])
  const dirty = JSON.stringify(view) !== JSON.stringify(original)
  const filter = archive ? archiveFilter : view.filter
  const results = useMemo(() => {
    const current = p.items.filter((i) => i.archived === archive)
    const matches = filterItems(current, filter, p.fields, p.viewer.login)
    return archive ? matches : sortItems(matches, view.sort, p.fields)
  }, [p, archive, filter, view.sort])
  const items = useMemo(() => {
    if (archive || !view.slice || slice === undefined) return results
    return results.filter((i) => {
      const a = displayValues(i, view.slice!, p.fields)
      return slice === '' ? !a.length : a.includes(slice)
    })
  }, [results, archive, slice, view.slice, p.fields])

  // Match the lifetime of the keyed view, including the table shared with the archive.
  const layout = archive ? 'TABLE_LAYOUT' : page === 'project' ? view.layout : ''
  const scope = view.id + ':' + layout
  const [folds, setFolds] = useState<typeof defaultRows & {scope: string}>()
  const {expanded, collapsed} = folds?.scope === scope ? folds : defaultRows
  useEffect(() => {
    setFolds((old) => (old?.scope === scope ? old : undefined))
  }, [scope])
  function toggleRow(kind: keyof typeof defaultRows, key: string) {
    setFolds((old) => {
      const current = old?.scope === scope ? old : defaultRows
      const next = new Set(current[kind])
      if (!next.delete(key)) next.add(key)
      return {...current, scope, [kind]: next}
    })
  }
  const rows = useMemo(
    () => viewRows(p, view, items, expanded, collapsed, archive),
    [p, view, items, expanded, collapsed, archive],
  )

  useEffect(() => {
    setSelected([])
    setSlice(undefined)
    setPicker(undefined)
  }, [active, view.slice, page])
  useEffect(() => {
    setSelected((old) => old.filter((id) => items.some((i) => i.id === id)))
  }, [items])

  function openAI() {
    if (aiSession()) setAIOpen(true)
    else setModal({type: 'aiSettings', ask: true})
  }
  function openItem(i: Item, comment?: string) {
    if (i.kind !== 'Redacted') setDrawer(i.id, comment)
  }
  function renameItem(item: Item) {
    if (!p.canUpdate || item.kind === 'Redacted' || item.permissions?.update === false) return
    prompt({
      title: 'Edit title',
      label: 'Save title',
      input: item.title,
      hint: 'Title',
      text: live && item.repo ? 'This changes the title in ' + item.repo.nameWithOwner + '.' : undefined,
      accept: (title) => {
        if (title === item.title) return
        return commit((out, remote) => {
          if (getItem(out, item.id).title !== item.title)
            throw Error('The title changed. Reopen the editor to see the latest version.')
          return editContent(item.id, {title})(out, remote)
        })
      },
    })
  }
  function edit(anchor: Anchor, field: Field, ...ids: string[]) {
    if (p.canUpdate && !session.writing) setPicker({anchor, ids, field})
  }
  function add(context: AddContext = {}) {
    setModal({type: 'add', context})
  }
  function prompt(prompt: Prompt) {
    setModal({type: 'prompt', prompt})
  }
  function setView(id: string) {
    setActive(id)
    remember(base + ':last', id)
    setPage('project')
    setDrawer(undefined)
    setPicker(undefined)
  }
  function patch(part: Partial<View>) {
    setDrafts((m) => ({...m, [view.id]: patchView(original, part, m[view.id])}))
  }
  function changeFilter(text: string) {
    if (archive) setArchiveFilter(text)
    else patch({filter: text})
  }
  function discard(id = view.id) {
    setDrafts((old) => {
      const next = {...old}
      delete next[id]
      return next
    })
  }
  function chartFor(view?: View) {
    setChart(view)
    setPage('insights')
  }
  function saveLocal(next: View, prior?: View) {
    const key = base + ':views'
    const overrides = stored<Record<string, LocalView>>(key, {})
    overrides[next.id] = localSettings(next, prior, overrides[next.id])
    remember(key, overrides)
  }
  async function saveView(rename?: string) {
    const changes = rename === undefined ? draft : patchView(original, {name: rename})
    await commit(async (out, remote) => {
      const current = out.views.find((v) => v.id === original.id)
      if (!current) throw Error('This view was removed. Refresh the project before editing.')
      const next = mergeView(current, changes, true)
      if (remote) {
        await api.updateView(next, out.fields, current)
        saveLocal(next, current)
      }
      out.views = out.views.map((v) => (v.id === next.id ? next : v))
    })
    if (rename === undefined && draft)
      setDrafts((old) => {
        const next = {...old}
        const newer = next[original.id]
        if (newer === draft) delete next[original.id]
        else if (newer) next[original.id] = {base: draft.edited, edited: newer.edited}
        return next
      })
    setNotice(
      rename !== undefined
        ? 'View renamed'
        : live
          ? 'View saved. Sorting and grouping stay on this device.'
          : 'View saved',
    )
  }
  async function createView(layout: Layout, name: string, source?: View) {
    const fresh = blankView(p, layout, name)
    const next = source ? {...source, id: fresh.id, number: fresh.number, name} : fresh
    await commit(async (out, remote) => {
      if (remote) {
        Object.assign(next, await api.createView(out.id, next, out.fields))
        saveLocal(next)
      }
      out.views.push(next)
    })
    setView(next.id)
  }
  function askView(layout: Layout, clone = false) {
    const label = layout === 'BOARD_LAYOUT' ? 'Board' : layout === 'ROADMAP_LAYOUT' ? 'Roadmap' : 'Table'
    prompt({
      title: clone ? 'Duplicate view' : 'New ' + label.toLowerCase() + ' view',
      label: clone ? 'Duplicate view' : 'Create view',
      hint: 'View name',
      input: clone ? view.name + ' copy' : label + (p.views.some((v) => v.name === label) ? ' 2' : ''),
      accept: async (name) => {
        try {
          await createView(layout, name, clone ? view : undefined)
        } catch (e) {
          if (!(e instanceof api.PartialWriteError)) throw e
        }
      },
    })
  }
  function removeView() {
    prompt({
      title: 'Delete view?',
      label: 'Delete view',
      danger: true,
      text: `Delete “${view.name}”${live ? ' for everyone on GitHub' : ''}? Items stay in the project.`,
      accept: async () => {
        await commit(async (out, remote) => {
          if (remote) await api.deleteView(view.id)
          out.views = out.views.filter((v) => v.id !== view.id)
        })
        discard()
        setView(p.views.find((v) => v.id !== view.id)!.id)
      },
    })
  }
  function reorder(from: number, to: number) {
    if (to < 0 || to >= p.views.length || from === to) return
    void handle(() =>
      commit(
        (out) => {
          const [moved] = out.views.splice(from, 1)
          out.views.splice(to, 0, moved)
          if (live)
            remember(
              base + ':order',
              out.views.map((v) => v.id),
            )
        },
        {local: true},
      ),
    )
  }
  function membership(ids: string[], action: 'archive' | 'restore' | 'remove') {
    const noun = ids.length === 1 ? 'item' : 'items'
    async function execute() {
      await commit(changeMembership(ids, action))
      setSelected([])
      if (drawer && ids.includes(drawer)) setDrawer(undefined)
      setNotice(
        `${ids.length} ${noun} ${action === 'archive' ? 'archived' : action === 'restore' ? 'restored' : 'removed'}`,
      )
    }
    if (action === 'remove')
      prompt({
        title: `Remove ${ids.length} ${noun}?`,
        label: 'Remove from project',
        danger: true,
        text: 'Issues and pull requests stay in their repositories. Drafts and project field values will be lost.',
        accept: execute,
      })
    else void handle(execute)
  }
  const copy = (text: string) =>
    handle(async () => {
      if (native) await Desktop.copy(text)
      else await navigator.clipboard.writeText(text)
      setNotice('Copied to clipboard')
    })
  async function exportData() {
    const text = exportTSV(items, view.fields, p.fields)
    if (native) {
      if (await Desktop.export(text)) setNotice('View exported')
    } else {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([text], {type: 'text/tab-separated-values;charset=utf-8'}))
      a.download = view.name + '.tsv'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 5000)
    }
  }
  function fieldDialog(field?: Field) {
    setModal({type: 'field', field})
  }
  async function saveField(field: Field, link = false, remove = false, baseline?: Field) {
    const old = baseline ?? (remove ? field : undefined)
    let saved = field
    await commit(
      async (out, remote) => {
        const current = out.fields.find((f) => f.id === old?.id)
        if (old && !current) throw Error('This field was removed. Refresh the project before editing.')
        if (old && JSON.stringify(current) !== JSON.stringify(old))
          throw Error('This field changed. Reopen the editor to see the latest version.')
        if (remote) {
          if (remove) await api.deleteField(field.id)
          else if (link) saved = await api.addIssueField(p.id, field.issueFieldId!)
          else if (old) await api.updateField(field, old)
          else saved = await api.newField(p.id, field)
        } else {
          saved = {
            ...field,
            id: field.id || localId(),
            options: field.options?.map((o) => ({...o, id: o.id || localId()})),
          }
        }
        if (old) {
          if (remove) out.fields = out.fields.filter((f) => f.id !== old.id)
          else out.fields = out.fields.map((f) => (f.id === old.id ? saved : f))
          if (!remote)
            for (const i of out.items) {
              const value = i.values[old.id]
              if (remove) delete i.values[old.id]
              else if (saved.options && value) {
                const valid = String(value)
                  .split(',')
                  .filter((id) => saved.options?.some((o) => o.id === id))
                if (valid.length) i.values[old.id] = valid.join(',')
                else delete i.values[old.id]
              }
            }
          updateFieldViews(out, remote, old.name, remove ? undefined : saved.name)
        } else out.fields.push(saved)
      },
      {forceRefresh: !!old || link},
    )
    if (old) {
      const rename = (v: View) => renameField(v, old.name, remove ? undefined : saved.name)
      setDrafts((prev) =>
        Object.fromEntries(
          Object.entries(prev).map(([id, v]) => [id, {base: rename(v.base), edited: rename(v.edited)}]),
        ),
      )
    } else if (!view.fields.includes(saved.name)) patch({fields: [...view.fields, saved.name]})
    setNotice(remove ? 'Field removed' : old ? 'Field updated' : 'Field added')
    return true
  }
  return {
    ...session,
    base,
    view,
    dirty,
    items,
    ...rows,
    expanded,
    collapsed,
    toggleItem: (id: string) => toggleRow('expanded', id),
    toggleGroup: (key: string) => toggleRow('collapsed', key),
    results,
    page,
    setPage,
    archive,
    original,
    setView,
    patch,
    filter,
    changeFilter,
    discard,
    saveView,
    askView,
    removeView,
    reorder,
    chart,
    chartFor,
    selected,
    setSelected,
    slice,
    setSlice,
    modal,
    setModal,
    aiOpen,
    setAIOpen,
    openAI,
    drawer,
    commentDraft: panel?.comment,
    setDrawer,
    picker,
    setPicker,
    membership,
    openItem,
    renameItem,
    edit,
    add,
    prompt,
    copy,
    exportData,
    fieldDialog,
    saveField,
    search,
    quickAdd,
  }
}
export const DeskContext = createContext<ReturnType<typeof useDeskState> | null>(null)
export const useDesk = () => useContext(DeskContext)!
