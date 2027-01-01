import {useEffect, useEffectEvent, useLayoutEffect, useState} from 'react'
import {createRoot} from 'react-dom/client'
import '@primer/primitives/dist/css/primitives.css'
import '@primer/primitives/dist/css/functional/themes/dark.css'
import '@primer/primitives/dist/css/functional/themes/light.css'
import {ThemeProvider} from '@primer/react/next'
import {BaseStyles, Button, ButtonGroup, CounterLabel, IconButton, Spinner} from '@primer/react'
import {
  ArchiveIcon,
  ArrowLeftIcon,
  CheckCircleFillIcon,
  CopyIcon,
  DownloadIcon,
  GearIcon,
  GraphIcon,
  InfoIcon,
  KebabHorizontalIcon,
  LinkExternalIcon,
  MarkGithubIcon,
  ProjectTemplateIcon,
  SidebarCollapseIcon,
  WorkflowIcon,
  XIcon,
  NoteIcon,
} from '@primer/octicons-react'
import {useSession, type ActiveSession} from './workspace'
import {DeskContext, useDesk, useDeskState} from './desk'
import {anchorAt, Failure, Menu} from './ui'
import {stored, remember} from './project'
import {Dialogs} from './Dialogs'
import {floatingChat} from './panels'
import {WorkspaceFrame, type Appearance} from './WorkspaceFrame'
import {FilterBar, SlicePane, ViewOptions, ViewTabs, type ViewPopup} from './ViewBar'
import {CellEditor} from './Cells'
import {Selection, Table} from './Table'
import {Board} from './Board'
import {Roadmap} from './Roadmap'
import {Insights} from './Insights'
import {ProjectDetails, Settings, StatusLabel, Workflows} from './ProjectPanels'
import './style.css'

const titles = {
  settings: 'Settings',
  workflows: 'Workflows',
  insights: 'Insights',
  archive: 'Archived items',
  project: '',
}
function Heading() {
  const {p, page, setPage, live, setDetails, setModal, chartFor, handle, exportData} = useDesk()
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
          <h2>{titles[page]}</h2>
        </div>
      ) : (
        <ViewTabs />
      )}
      {!secondary && current && (
        <button className="plain" aria-label="View status updates" onClick={() => setDetails(true)}>
          <StatusLabel value={current.status} />
        </button>
      )}
      <ButtonGroup className="projectSections">
        <Button
          aria-label="Insights"
          title="Insights"
          leadingVisual={GraphIcon}
          onClick={() => chartFor()}
          aria-pressed={page === 'insights'}
        >
          Insights
        </Button>
        <Button
          aria-label={workflows ? `Workflows (${workflows})` : 'Workflows'}
          title="Workflows"
          leadingVisual={WorkflowIcon}
          onClick={() => setPage('workflows')}
          aria-pressed={page === 'workflows'}
        >
          Workflows {workflows > 0 && <CounterLabel>{workflows}</CounterLabel>}
        </Button>
      </ButtonGroup>
      <div className="projectTools">
        <IconButton
          aria-label="Project details"
          icon={SidebarCollapseIcon}
          onClick={() => setDetails(true)}
        />
        <Menu
          label="View more options"
          anchor={<IconButton aria-label="View more options" icon={KebabHorizontalIcon} />}
          items={[
            p.canUpdate &&
              !p.template && {
                label: 'Add status update',
                icon: <NoteIcon />,
                run: () => setModal({type: 'update'}),
              },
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
  const {view, archive} = useDesk()
  const [popup, setPopup] = useState<ViewPopup>()
  const open = (el: HTMLElement, mode: ViewPopup['mode']) => setPopup({anchor: anchorAt(el), mode})
  return (
    <>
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
          <Roadmap />
        )}
      </div>
    </>
  )
}
function useShortcuts(desk: ReturnType<typeof useDesk>) {
  const key = useEffectEvent((e: KeyboardEvent) => {
    const {page, modal, picker, details, panels, p, setModal} = desk
    if (e.defaultPrevented || e.isComposing || modal || picker || details) return
    const target = e.target as HTMLElement
    const mod = e.metaKey || e.ctrlKey
    const k = e.key.toLowerCase()
    if (page === 'project' && mod && k === 'j') {
      e.preventDefault()
      if (e.repeat) return
      const text = target.matches('input,textarea,[contenteditable=true]')
        ? ''
        : window.getSelection()?.toString().trim()
      desk.openAI(text || undefined)
      return
    }
    if (
      (panels.length && !floatingChat(panels)) ||
      target.closest('[role=dialog],[role=menu],[role=menuitem]')
    )
      return
    if (mod && k === 's' && page === 'project' && desk.dirty && p.canUpdate) {
      void desk.handle(() => desk.saveView())
    } else if (target.matches('input,textarea,select,[contenteditable=true]')) return
    else if (k === '/' && desk.search.current) {
      desk.search.current.focus()
      desk.search.current.select()
    } else if (mod && k === 'k') setModal({type: 'quick'})
    else if (mod && k === 'o') setModal({type: 'connection'})
    else if (mod && k === 'r') void desk.refresh()
    else if (e.ctrlKey && k === ' ' && page === 'project' && p.canUpdate) {
      if (desk.quickAdd.current) desk.quickAdd.current.focus()
      else desk.add()
    } else if (k === '?') setModal({type: 'keys'})
    else if (k === 'escape') {
      if (desk.selected.length) desk.setSelected([])
      else if (page !== 'project') desk.setPage('project')
      return
    } else return
    e.preventDefault()
  })
  useEffect(() => {
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [])
}

function Workspace({session, ...props}: Appearance & {session: ActiveSession}) {
  const desk = useDeskState(session)
  const {
    p,
    page,
    details,
    setDetails,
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
  useEffect(() => {
    document.title = p.title + ' · Project Desk'
  }, [p.title])
  useShortcuts(desk)
  return (
    <DeskContext.Provider value={desk}>
      <WorkspaceFrame {...props}>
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
            openGitHub={live ? () => openGitHub(p.url + '/insights') : undefined}
          />
        ) : page === 'settings' ? (
          <Settings />
        ) : page === 'workflows' ? (
          <Workflows />
        ) : (
          <ProjectViews />
        )}
      </WorkspaceFrame>
      {details && <ProjectDetails close={() => setDetails(false)} />}
      {picker && p.items.some((i) => i.id === picker.ids[0]) && (
        <CellEditor
          key={picker.field.id + picker.ids[0]}
          picker={picker}
          close={() => setPicker(undefined)}
        />
      )}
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
  useLayoutEffect(() => {
    document.documentElement.dataset.colorMode = mode
  }, [mode])
  const toggle = () => {
    remember('desk:dark', !dark)
    setDark(!dark)
  }
  return (
    <ThemeProvider colorMode={mode} dayScheme="light" nightScheme="dark">
      <BaseStyles className="app">
        {session.p ? (
          <Workspace
            key={session.p.viewer.id + ':' + session.p.id + ':' + session.opening}
            session={{...session, p: session.p}}
            dark={dark}
            toggle={toggle}
          />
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
