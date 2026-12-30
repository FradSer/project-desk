import {useEffect, useState} from 'react'
import {createRoot} from 'react-dom/client'
import '@primer/primitives/dist/css/primitives.css'
import '@primer/primitives/dist/css/functional/themes/dark.css'
import '@primer/primitives/dist/css/functional/themes/light.css'
import {ThemeProvider} from '@primer/react/next'
import {BaseStyles, Button, ButtonGroup, CounterLabel, IconButton, Label, Spinner} from '@primer/react'
import {
  AiModelIcon,
  ArchiveIcon,
  ArrowLeftIcon,
  BrowserIcon,
  CheckCircleFillIcon,
  CopyIcon,
  DownloadIcon,
  GearIcon,
  GraphIcon,
  InfoIcon,
  KebabHorizontalIcon,
  LinkExternalIcon,
  LockIcon,
  MarkGithubIcon,
  MoonIcon,
  PlusIcon,
  ProjectIcon,
  ProjectTemplateIcon,
  QuestionIcon,
  SearchIcon,
  SidebarCollapseIcon,
  SunIcon,
  SyncIcon,
  ThreeBarsIcon,
  WorkflowIcon,
  XIcon,
} from '@primer/octicons-react'
import {native, SessionContext, useSession} from './workspace'
import {DeskContext, useDesk, useDeskState} from './desk'
import {anchorAt, Face, Failure, Menu} from './ui'
import {stored, remember} from './project'
import {updateItems} from './actions'
import {Dialogs} from './Dialogs'
import {Assistant} from './Assistant'
import {FilterBar, SlicePane, ViewOptions, ViewTabs, type ViewPopup} from './ViewBar'
import {CellEditor} from './Cells'
import {Selection, Table} from './Table'
import {Board} from './Board'
import {Roadmap} from './Roadmap'
import {Insights} from './Insights'
import {ProjectDetails, Settings, StatusLabel, Workflows} from './ProjectPanels'
import {ItemPanel} from './ItemPanel'
import './style.css'

type Appearance = {dark: boolean; toggle: () => void}
function TopBar({dark, toggle}: Appearance) {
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
          {label: 'Keyboard shortcuts', icon: <QuestionIcon />, run: () => setModal({type: 'keys'}), keyHint: '?'},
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
        <button className="plain" onClick={connect}>
          {p.owner}
        </button>
        <span>/</span>
        <button className="plain" onClick={connect}>
          Projects
        </button>
        <span>/</span>
        <button className="plain inline truncate" onClick={home}>
          <strong className="truncate">{p.title}</strong>
          {!p.public && <LockIcon size={12} />}
        </button>
      </nav>
      {!live && (
        <button className="plain" onClick={connect}>
          <Label variant="accent">Local sample</Label>
        </button>
      )}
      {live && !p.canUpdate && <Label>Read-only</Label>}
      <span className="grow" />
      <button className="searchTrigger" onClick={() => setModal({type: 'quick'})} aria-label="Find a view or item">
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
            icon={LinkExternalIcon}
            className="outlineBtn"
            onClick={() => window.open(p.url + '/views/' + view.number, '_blank', 'noopener,noreferrer')}
          />
        </>
      ) : (
        native && (
          <Button leadingVisual={MarkGithubIcon} onClick={connect}>
            Connect GitHub
          </Button>
        )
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
          {label: 'Switch project or account', icon: <MarkGithubIcon />, run: connect},
          {label: 'AI settings', icon: <AiModelIcon />, run: () => setModal({type: 'aiSettings'})},
          live && {label: 'Open GitHub window', icon: <BrowserIcon />, run: () => openGitHub(p.url, true)},
          'divider',
          {label: dark ? 'Light theme' : 'Dark theme', icon: dark ? <SunIcon /> : <MoonIcon />, run: toggle},
          live && {label: 'Refresh every 2 minutes', checked: auto, run: toggleAuto},
          {label: 'Keyboard shortcuts', icon: <QuestionIcon />, run: () => setModal({type: 'keys'})},
        ]}
      />
    </header>
  )
}
const titles = {
  settings: 'Settings',
  workflows: 'Workflows',
  insights: 'Insights',
  archive: 'Archived items',
  project: '',
}
function Heading() {
  const {p, page, setPage, live, setDrawer, setModal, chartFor, view, handle, exportData, openGitHub} = useDesk()
  const workflows = p.workflows.filter((w) => w.enabled).length
  const current = p.statusUpdates[0]
  const secondary = page !== 'project'
  return (
    <div className="projectTitle">
      {secondary ? (
        <div className="inline">
          <IconButton
            icon={ArrowLeftIcon}
            aria-label="Back to project"
            variant="invisible"
            onClick={() => setPage('project')}
          />
          <h1>{titles[page]}</h1>
        </div>
      ) : (
        <h1>
          {!p.public && <LockIcon />}
          {p.title}
          {p.closed && <Label>Closed</Label>}
          {p.template && <Label>Template</Label>}
        </h1>
      )}
      <span className="grow" />
      {!secondary && (
        <>
          {current ? (
            <button className="plain" aria-label="View status updates" onClick={() => setDrawer('details')}>
              <StatusLabel value={current.status} />
            </button>
          ) : (
            p.canUpdate &&
            !p.template && (
              <button className="plain addUpdate" onClick={() => setModal({type: 'update'})}>
                Add status update
              </button>
            )
          )}
        </>
      )}
      <ButtonGroup>
        <Button leadingVisual={GraphIcon} onClick={() => chartFor()} aria-pressed={page === 'insights'}>
          Insights
        </Button>
        <Button
          leadingVisual={WorkflowIcon}
          onClick={() => setPage('workflows')}
          aria-pressed={page === 'workflows'}
        >
          Workflows {workflows > 0 && <CounterLabel>{workflows}</CounterLabel>}
        </Button>
      </ButtonGroup>
      <div className="projectTools">
        <IconButton aria-label="Project details" icon={SidebarCollapseIcon} onClick={() => setDrawer('details')} />
        <Menu
          label="View more options"
          anchor={<IconButton aria-label="View more options" icon={KebabHorizontalIcon} />}
          items={[
            {label: 'Archived items', icon: <ArchiveIcon />, run: () => setPage('archive')},
            {label: 'Settings', icon: <GearIcon />, run: () => setPage('settings')},
            live && {label: 'Make a copy', icon: <CopyIcon />, run: () => setModal({type: 'copy'})},
            live &&
              !p.user && {
                label: 'Copy as template',
                icon: <ProjectTemplateIcon />,
                run: () => setModal({type: 'template'}),
              },
            {label: 'Export view data', icon: <DownloadIcon />, run: () => handle(exportData)},
            'divider',
            live && {
              label: 'Open GitHub window',
              icon: <BrowserIcon />,
              run: () => openGitHub(p.url + '/views/' + view.number, true),
            },
            {label: 'Keyboard shortcuts', icon: <QuestionIcon />, run: () => setModal({type: 'keys'})},
            {
              label: 'GitHub Docs',
              icon: <LinkExternalIcon />,
              run: () =>
                window.open(
                  'https://docs.github.com/en/issues/planning-and-tracking-with-projects',
                  '_blank',
                  'noopener,noreferrer',
                ),
            },
          ]}
        />
      </div>
    </div>
  )
}
function ProjectViews() {
  const d = useDesk()
  const {p, view, items, archive} = d
  const [popup, setPopup] = useState<ViewPopup>()
  const open = (el: HTMLElement, mode: ViewPopup['mode']) => setPopup({anchor: anchorAt(el), mode})
  return (
    <>
      {!archive && <ViewTabs />}
      <FilterBar open={(el) => open(el, 'main')} />
      {popup && <ViewOptions popup={popup} close={() => setPopup(undefined)} />}
      <Selection />
      <div className="viewArea" key={view.id}>
        {!archive && <SlicePane />}
        {archive || view.layout === 'TABLE_LAYOUT' ? (
          <Table showFields={(el) => open(el, 'fields')} />
        ) : view.layout === 'BOARD_LAYOUT' ? (
          <Board />
        ) : (
          <Roadmap
            project={p}
            items={items}
            groups={d.roadmapGroups ?? []}
            collapsed={d.collapsed}
            onToggleGroup={d.toggleGroup}
            view={view}
            readOnly={!p.canUpdate}
            onView={d.patch}
            onOpen={d.openItem}
            onDates={(i, values) => d.commit(updateItems([i.id], values))}
            onError={d.setError}
            writing={d.writing}
            onAdd={d.add}
            onAddField={() => d.fieldDialog()}
          />
        )}
      </div>
    </>
  )
}
function Workspace(props: Appearance) {
  const desk = useDeskState()
  const {
    p,
    page,
    setPage,
    drawer,
    setDrawer,
    modal,
    setModal,
    picker,
    setPicker,
    live,
    chart,
    openGitHub,
    error,
    setError,
    notice,
    setNotice,
    connectError,
    setConnectError,
  } = desk
  const item = p.items.find((i) => i.id === drawer)
  useEffect(() => {
    document.title = p.title + ' · Project Desk'
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || modal || picker || drawer) return
      const target = e.target as HTMLElement
      if (page === 'project' && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault()
        if (desk.aiOpen) desk.setAIOpen(false)
        else desk.openAI()
        return
      }
      if (target.closest('[role=dialog],[role=menu],[role=menuitem]')) return
      const meta = e.metaKey || e.ctrlKey
      const inField = target.matches('input,textarea,select,[contenteditable=true]')
      const k = e.key.toLowerCase()
      if (meta && k === 's' && page === 'project' && desk.dirty && p.canUpdate) {
        e.preventDefault()
        void desk.handle(() => desk.saveView())
        return
      }
      if (inField) return
      if (e.key === '/' && desk.search.current) {
        e.preventDefault()
        desk.search.current.focus()
        desk.search.current.select()
      }
      if (meta && k === 'k') {
        e.preventDefault()
        setModal({type: 'quick'})
      }
      if (meta && k === 'o') {
        e.preventDefault()
        setModal({type: 'connection'})
      }
      if (meta && k === 'r') {
        e.preventDefault()
        void desk.refresh()
      }
      if (e.ctrlKey && e.key === ' ' && page === 'project' && p.canUpdate) {
        e.preventDefault()
        if (desk.quickAdd.current) desk.quickAdd.current.focus()
        else desk.add()
      }
      if (e.key === '?') {
        e.preventDefault()
        setModal({type: 'keys'})
      }
      if (e.key === 'Escape') {
        if (desk.selected.length) desk.setSelected([])
        else if (page !== 'project') setPage('project')
      }
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  })
  return (
    <DeskContext.Provider value={desk}>
      <TopBar {...props} />
      {!live && !!connectError && (
        <div className="connectionHint">
          <InfoIcon />
          <span className="grow truncate" title={connectError}>
            {connectError}
          </span>
          <Button size="small" onClick={() => setModal({type: 'connection'})}>
            Connect
          </Button>
          <IconButton
            aria-label="Dismiss"
            icon={XIcon}
            variant="invisible"
            size="small"
            onClick={() => setConnectError('')}
          />
        </div>
      )}
      <Heading />
      {p.warnings?.map((w) => (
        <div className="connectionHint" key={w}>
          <InfoIcon />
          {w}
        </div>
      ))}
      {page === 'insights' ? (
        <Insights
          key={chart?.id || 'default'}
          project={p}
          view={chart}
          live={live}
          openGitHub={() => openGitHub(p.url + '/insights')}
        />
      ) : page === 'settings' ? (
        <Settings />
      ) : page === 'workflows' ? (
        <Workflows />
      ) : (
        <ProjectViews />
      )}
      {drawer === 'details' && <ProjectDetails close={() => setDrawer(undefined)} />}
      {item && <ItemPanel item={item} key={item.id} close={() => setDrawer(undefined)} />}
      {picker && p.items.some((i) => i.id === picker.ids[0]) && (
        <CellEditor key={picker.field.id + picker.ids[0]} picker={picker} close={() => setPicker(undefined)} />
      )}
      <Assistant />
      <Dialogs />
      {error ? (
        <div className="toastBox">
          <Failure text={error} close={() => setError('')} />
        </div>
      ) : (
        notice && (
          <div className="toastBox">
            <div className="toast" role="status">
              <CheckCircleFillIcon fill="var(--fgColor-success)" />
              {notice}
              <button className="iconPlain" aria-label="Dismiss" onClick={() => setNotice('')}>
                <XIcon />
              </button>
            </div>
          </div>
        )
      )}
    </DeskContext.Provider>
  )
}

function App() {
  const session = useSession()
  const [dark, setDark] = useState(() => stored('desk:dark', true))
  const mode = dark ? 'dark' : 'light'
  document.documentElement.dataset.colorMode = mode
  const toggle = () => {
    remember('desk:dark', !dark)
    setDark(!dark)
  }
  return (
    <ThemeProvider colorMode={mode} dayScheme="light" nightScheme="dark">
      <BaseStyles className="app">
        {session.p ? (
          <SessionContext.Provider value={{...session, p: session.p}}>
            <Workspace
              key={session.p.viewer.id + session.p.id + ':' + session.opening}
              dark={dark}
              toggle={toggle}
            />
          </SessionContext.Provider>
        ) : (
          <div className="startup">
            <div className="topBar" />
            <div className="loadingProject">
              <MarkGithubIcon size={36} />
              <h2>Opening project</h2>
              <Spinner size="small" />
              <button className="textLink" onClick={() => session.showSample()}>
                Open local sample
              </button>
            </div>
          </div>
        )}
      </BaseStyles>
    </ThemeProvider>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
