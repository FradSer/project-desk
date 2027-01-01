import {Button, IconButton} from '@primer/react'
import {CheckIcon, XIcon} from '@primer/octicons-react'
import type {useThreads} from './aiThreads'
import {useDesk} from './desk'
import {ghpmFilter, matchingViews, projectHealth, type GhpmCommand} from './ghpm'
import {layouts} from './project'
import {Face, ItemIcon, LayoutIcon, tint} from './ui'

type Chat = ReturnType<typeof useThreads>

function Health({filter, chat}: {filter: string; chat: Chat}) {
  const {p, items, openItem} = useDesk()
  const {selected} = chat
  const {status, total, open, owners, unassigned} = projectHealth(
    p,
    chat.projectWide ? p.items : chat.items,
    selected,
    filter,
  )
  const size = chat.projectWide ? chat.context.total : selected.length || items.length
  const choices = p.fields.find((f) => f.name === 'Status')?.options
  const color = (name: string) => tint(choices?.find((o) => o.name === name)?.color)
  return (
    <>
      <div className="caption">
        {total} of {size} {chat.projectWide ? 'project' : selected.length ? 'selected' : 'visible'}{' '}
        {size === 1 ? 'item' : 'items'}
        {filter && ' · ' + filter}
      </div>
      <div className="ghpmCounts">
        <span>
          <strong>{total}</strong> total
        </span>
        <span>
          <strong>{open}</strong> open
        </span>
        <span>
          <strong>{unassigned.length}</strong> unassigned
        </span>
      </div>
      {!!total && !!status.length && (
        <>
          <div className="ghpmBar" aria-hidden="true">
            {status.map(
              ({name, count}) =>
                count > 0 && <span key={name} style={{flex: count, backgroundColor: color(name)}} />,
            )}
          </div>
          <div className="ghpmLegend">
            {status.map(({name, count}) => (
              <span key={name}>
                <i style={{backgroundColor: color(name)}} />
                {name || 'No status'} <strong>{count}</strong>
              </span>
            ))}
          </div>
        </>
      )}
      {!!owners.length && (
        <>
          <h4>Open work by assignee</h4>
          {owners.map(({login, count, active}) => (
            <div className="pp-row ghpmOwner" key={login}>
              <Face who={{id: login, login}} size={18} />
              <span className="truncate grow">@{login}</span>
              {!!active && <span className="caption">{active} in progress</span>}
              <strong>{count}</strong>
            </div>
          ))}
        </>
      )}
      {!!unassigned.length && (
        <>
          <h4>Unassigned open items</h4>
          {unassigned.map((i) => (
            <button key={i.id} className="choice" onClick={() => openItem(i)}>
              <ItemIcon item={i} />
              <span className="truncate grow">{i.title}</span>
              {i.number && <span className="caption">#{i.number}</span>}
            </button>
          ))}
        </>
      )}
    </>
  )
}

export function GhpmReport({command, chat, close}: {command: GhpmCommand; chat: Chat; close: () => void}) {
  const {p, view, setView, changeFilter} = useDesk()
  const {id, name, argument} = command
  const views = matchingViews(p.views, id === 'ghpm-view' ? argument : '')
  const filter = ghpmFilter(p, argument)
  function change(apply: () => void) {
    apply()
    close()
  }
  return (
    <section className="aiSkills ghpmReport" aria-label={name}>
      <div className="pp-row">
        <strong className="grow">{name}</strong>
        <span className="caption">On device</span>
        <IconButton size="small" icon={XIcon} variant="invisible" aria-label="Close report" onClick={close} />
      </div>
      {id === 'ghpm-status' ? (
        <Health filter={filter} chat={chat} />
      ) : (
        <>
          {id === 'ghpm-init' && (
            <>
              <div className="caption">
                {p.title} · {p.canUpdate ? 'Can edit' : 'Read only'} · {p.repositories.length} linked
                repositories
              </div>
              <h4>Project fields</h4>
              <div className="caption">{p.fields.map((f) => f.name).join(' · ')}</div>
            </>
          )}
          {!!views.length && <h4>Saved views</h4>}
          {views.map((v) => {
            const Icon = LayoutIcon[v.layout]
            return (
              <button key={v.id} className="choice" onClick={() => change(() => setView(v.id))}>
                <Icon />
                <span className="grow truncate">
                  {v.name}
                  {v.filter && <span className="caption"> · {v.filter}</span>}
                </span>
                <span className="caption">{layouts[v.layout]}</span>
                {view.id === v.id && <CheckIcon />}
              </button>
            )
          })}
          {!views.length && argument && (
            <>
              <p>
                Replace the current view filter with <strong>{filter}</strong>? This stays local until you
                save the view.
              </p>
              <Button size="small" onClick={() => change(() => changeFilter(filter))}>
                Apply filter
              </Button>
            </>
          )}
        </>
      )}
    </section>
  )
}
