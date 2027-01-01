import {useMemo, useRef, useState} from 'react'
import type {Item} from './model'
import {localId} from './project'

type PanelState = {id: string; expanded?: boolean}
type ItemEntry = PanelState & {
  kind: 'item'
  itemId: string
  comment?: {key: string; text: string}
}
export type ChatEntry = PanelState & {kind: 'ai'; itemId?: string; history?: boolean; quote?: string}
type Entry = ItemEntry | ChatEntry
export type ItemLayer = ItemEntry & {item: Item}
export type Panel = ItemLayer | ChatEntry

export function floatingChat(panels: Panel[]) {
  return panels.length === 1 && panels[0].kind === 'ai' && !panels[0].expanded
}

// Each citation opens above its chat, even when the original editor is below
// that chat. A comment review explicitly targets an existing editor instead.
export function itemEntry(panels: Entry[], itemId: string, comment?: string): ItemEntry {
  const editor = panels.filter((p): p is ItemEntry => p.kind === 'item' && p.itemId === itemId).at(-1)
  const request = comment ? {key: localId(), text: comment} : undefined
  if (editor && request) return {...editor, comment: request}
  if (editor && panels.at(-1)?.kind !== 'ai') return editor
  return {kind: 'item', id: localId(), itemId, comment: request}
}

export function usePanels(items: Item[]) {
  const [stack, setStack] = useState<Entry[]>([])
  const panelOpener = useRef<Element>(null)
  const panels = useMemo(
    () =>
      stack.flatMap<Panel>((entry) => {
        if (entry.kind === 'ai') return [entry]
        const item = items.find((i) => i.id === entry.itemId && i.kind !== 'Redacted')
        return item ? [{...entry, item}] : []
      }),
    [items, stack],
  )
  const top = panels.at(-1)
  function raise(entry: Entry) {
    if (!panels.length) panelOpener.current = document.activeElement
    setStack((old) => [...old.filter((layer) => layer.id !== entry.id), entry])
  }
  // Switching tabs keeps the same window. Opening a chat from an item adds a layer.
  function openChat(itemId?: string, options: {history?: boolean; quote?: string; newLayer?: boolean} = {}) {
    const current = top?.kind === 'ai' && !options.newLayer ? top : undefined
    const {history, quote} = options
    raise({id: current?.id ?? localId(), kind: 'ai', itemId, history, quote, expanded: current?.expanded})
  }
  function togglePanelSize(id: string) {
    setStack((old) => old.map((p) => (p.id === id ? {...p, expanded: !p.expanded} : p)))
  }
  function openItem(i: Item, comment?: string) {
    if (i.kind === 'Redacted' || (top?.kind === 'item' && i.id === top.itemId && !comment)) return
    raise(itemEntry(stack, i.id, comment))
  }
  function closePanel(id: string) {
    setStack((old) => old.filter((layer) => layer.id !== id))
  }
  function closeChats() {
    setStack((old) => old.filter((layer) => layer.kind !== 'ai'))
  }
  function closeEditors(ids: string[], action: 'archive' | 'restore' | 'remove') {
    // Only removal discards other editors of the same item.
    if (action === 'remove')
      setStack((old) => old.filter((layer) => layer.kind !== 'item' || !ids.includes(layer.itemId)))
    else if (top?.kind === 'item' && ids.includes(top.itemId)) closePanel(top.id)
  }
  return {panels, panelOpener, openItem, openChat, closeChats, closePanel, closeEditors, togglePanelSize}
}
