import {memo, useLayoutEffect, type ReactNode} from 'react'
import {Button, IconButton, Label} from '@primer/react'
import {
  AiModelIcon,
  ArchiveIcon,
  ArrowSwitchIcon,
  GearIcon,
  LockIcon,
  MarkGithubIcon,
  MoonIcon,
  PlusIcon,
  ProjectIcon,
  ProjectTemplateIcon,
  QuestionIcon,
  SearchIcon,
  SunIcon,
  SyncIcon,
  ThreeBarsIcon,
} from '@primer/octicons-react'
import {AISettingsDialog} from './AIDialog'
import {ChatDock, ChatPanel} from './Assistant'
import {floatingChat} from './panels'
import {currentThread, useThreadStore} from './aiThreads'
import {IssuePeek} from './IssuePeek'
import {useDesk} from './desk'
import {ItemPanel} from './ItemPanel'
import {useSummaries} from './ItemSummary'
import {Face, Menu} from './ui'
import {native} from './workspace'

export type Appearance = {dark: boolean; toggle: () => void}
const TopBar = memo(function TopBar({dark, toggle}: Appearance) {
  const {
    p,
    live,
    view,
    setModal,
    loading,
    writing,
    refresh,
    openGitHub,
    setPage,
    auto,
    toggleAuto,
    showSample,
    prompt,
  } = useDesk()
  const connect = () => setModal({type: 'connection'})
  const home = () => setPage('project')
  return (
    <header className="topBar">
      <Menu
        label="Projects"
        align="start"
        anchor={<IconButton icon={ThreeBarsIcon} aria-label="Open navigation" className="outlineBtn" />}
        items={[
          {label: 'Open project', icon: <ProjectIcon />, run: connect, keyHint: '⌘ O'},
          live && {label: 'Create project', icon: <PlusIcon />, run: () => setModal({type: 'newProject'})},
          'divider',
          {label: 'Archived items', icon: <ArchiveIcon />, run: () => setPage('archive')},
          {label: 'Project settings', icon: <GearIcon />, run: () => setPage('settings')},
          {
            label: 'Keyboard shortcuts',
            icon: <QuestionIcon />,
            run: () => setModal({type: 'keys'}),
            keyHint: '?',
          },
          'divider',
          live
            ? {label: 'Open local sample', icon: <ProjectTemplateIcon />, run: () => showSample()}
            : {
                label: 'Reset local sample',
                run: () =>
                  prompt({
                    title: 'Reset sample?',
                    text: 'This replaces local sample edits with the original sample data.',
                    danger: true,
                    label: 'Reset sample',
                    accept: () => showSample(true),
                  }),
              },
        ]}
      />
      <button className="plain brand" aria-label="Project Desk" onClick={home}>
        <MarkGithubIcon size={29} />
      </button>
      <nav className="breadcrumb" aria-label="Breadcrumbs">
        <button className="plain truncate" onClick={connect} title={p.owner}>
          {p.owner}
        </button>
        <span>/</span>
        <button className="plain projectsLink" onClick={connect}>
          Projects
        </button>
        <span>/</span>
        <h1>
          <button className="plain inline" onClick={home} title={p.owner + ' / ' + p.title}>
            <span className="truncate">{p.title}</span>
            {!p.public && <LockIcon size={12} />}
          </button>
        </h1>
      </nav>
      {p.closed && <Label>Closed</Label>}
      {p.template && <Label>Template</Label>}
      {!live && (
        <button className="plain" onClick={connect}>
          <Label variant="accent">Local sample</Label>
        </button>
      )}
      {live && !p.canUpdate && <Label>Read-only</Label>}
      <span className="grow" />
      <button
        className="searchTrigger"
        onClick={() => setModal({type: 'quick'})}
        aria-label="Find a view or item"
      >
        <SearchIcon />
        <span className="grow">Search project</span>
        <kbd>⌘ K</kbd>
      </button>
      {live ? (
        <>
          <IconButton
            aria-label={writing ? 'Saving changes' : loading ? 'Refreshing' : 'Refresh project'}
            icon={SyncIcon}
            disabled={writing || loading}
            className={'outlineBtn ' + (loading || writing ? 'spinning' : '')}
            onClick={() => refresh()}
          />
          <IconButton
            aria-label="Open on GitHub"
            icon={MarkGithubIcon}
            className="outlineBtn"
            onClick={() => openGitHub(p.url + '/views/' + view.number)}
          />
        </>
      ) : (
        native && <Button leadingVisual={MarkGithubIcon} onClick={connect}>Connect GitHub</Button>
      )}
      <span className="toolDivider" />
      <Menu
        label="Account and appearance"
        anchor={
          <button aria-label="Account and appearance" className="plain account">
            <Face who={p.viewer} size={31} />
          </button>
        }
        items={[
          {label: '@' + p.viewer.login, icon: <Face who={p.viewer} />, run: connect},
          {label: 'Switch project or account', icon: <ArrowSwitchIcon />, run: connect},
          {label: 'AI settings', icon: <AiModelIcon />, run: () => setModal({type: 'aiSettings'})},
          live && {label: 'View project on GitHub', icon: <MarkGithubIcon />, run: () => openGitHub(p.url)},
          'divider',
          {label: dark ? 'Light theme' : 'Dark theme', icon: dark ? <SunIcon /> : <MoonIcon />, run: toggle},
          live && {label: 'Refresh every 2 minutes', checked: auto, run: toggleAuto},
        ]}
      />
    </header>
  )
})

// Streaming replies update the launcher and the open panels, without rerendering the project view.
export function WorkspaceFrame({children, ...appearance}: Appearance & {children: ReactNode}) {
  const {panels, panelOpener, modal, setModal, page, closeChats} = useDesk()
  const store = useThreadStore()
  const summaries = useSummaries()
  const busy = store.threads.some((t) => t.pending)
  const floating = floatingChat(panels)
  const projectChat = currentThread(store.threads)
  useLayoutEffect(() => {
    if (floating && page !== 'project') closeChats()
    if (panels.length || !panelOpener.current) return
    const opener = panelOpener.current
    panelOpener.current = null
    queueMicrotask(() => {
      if (document.activeElement !== document.body) return
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({preventScroll: true})
      if (document.activeElement === document.body)
        document.querySelector<HTMLElement>('.aiLauncher')?.focus({preventScroll: true})
    })
  }, [panels.length, panelOpener, floating, page])
  return (
    <>
      <div style={{display: 'contents'}} inert={panels.length > 0 && !floating}>
        <TopBar {...appearance} />
        {children}
        {page === 'project' && (
          <div className="aiDockSlot">{panels.at(-1)?.kind !== 'ai' && <ChatDock store={store} />}</div>
        )}
      </div>
      {panels.map((entry) =>
        entry.kind === 'item' ? (
          <ItemPanel key={entry.id} entry={entry} summaries={summaries} />
        ) : (
          <ChatPanel key={entry.id} entry={entry} store={store} />
        ),
      )}
      {page === 'project' && !panels.length && (
        <IssuePeek allowQuote={!projectChat?.pending && !projectChat?.readOnly} />
      )}
      {modal?.type === 'aiSettings' && (
        <AISettingsDialog
          close={() => setModal(undefined)}
          reset={store.reset}
          setup={modal.ask}
          busy={busy}
        />
      )}
    </>
  )
}
