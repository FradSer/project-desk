import {useEffect, useId, useRef, useState} from 'react'
import {
  Button,
  Dialog,
  FormControl,
  IconButton,
  SegmentedControl,
  Select,
  TextInput,
  useConfirm,
} from '@primer/react'
import {
  ChevronDownIcon,
  ChevronUpIcon,
  IssueOpenedIcon,
  PlusIcon,
  ProjectIcon,
  TrashIcon,
} from '@primer/octicons-react'
import {listIssueFields} from './githubRead'
import {PartialWriteError} from './githubWrite'
import type {Field, Option, Project} from './model'
import {message, writableTypes} from './project'
import {Busy, Failure, tint, useResource} from './ui'
import './field-dialog.css'

type Props = {
  project: Project
  live: boolean
  field?: Field
  onClose: () => void
  onSave: (field: Field, link?: boolean, remove?: boolean, baseline?: Field) => Promise<boolean>
  onDelete: (field: Field) => Promise<boolean>
}

const typeLabels: Record<string, string> = {
  TEXT: 'Text',
  NUMBER: 'Number',
  DATE: 'Date',
  SINGLE_SELECT: 'Single select',
  MULTI_SELECT: 'Multi-select',
  ITERATION: 'Iteration',
}
const colors = ['GRAY', 'BLUE', 'GREEN', 'YELLOW', 'ORANGE', 'RED', 'PINK', 'PURPLE']
const day = 86_400_000
const isSelect = (type: string) => type === 'SINGLE_SELECT' || type === 'MULTI_SELECT'

function nextIteration(rows: Option[]): Option {
  const last = rows.reduce<Option | undefined>(
    (a, b) => ((a?.startDate || '') > (b.startDate || '') ? a : b),
    undefined,
  )
  const duration = last?.duration || 14
  const now = new Date()
  const start = last?.startDate
    ? Date.parse(last.startDate) + duration * day
    : now.getTime() - now.getTimezoneOffset() * 60000
  if (!Number.isFinite(new Date(start).getTime())) throw new Error('Check the start date and duration.')
  let n = rows.length + 1
  while (rows.some((row) => row.name === 'Iteration ' + n)) n++
  return {id: '', name: 'Iteration ' + n, startDate: new Date(start).toISOString().slice(0, 10), duration}
}

function validate(field: Field, fields: Field[]): Field {
  const name = field.name.trim()
  if (!name) throw new Error('Enter a field name.')
  if (fields.some((f) => f.id !== field.id && f.name.toLowerCase() === name.toLowerCase())) {
    throw new Error('A field with this name already exists.')
  }
  const options = field.options?.map((o) => ({...o, name: o.name.trim()}))
  if (options) {
    const iteration = field.type === 'ITERATION'
    const noun = iteration ? 'iteration' : 'option'
    if (!options.length) throw new Error('Add at least one ' + noun + '.')
    if (options.some((o) => !o.name)) throw new Error('Enter a name for each ' + noun + '.')
    if (new Set(options.map((o) => o.name.toLowerCase())).size !== options.length) {
      throw new Error('Give each ' + noun + ' a different name.')
    }
    if (iteration) {
      options.sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''))
      let end = -Infinity
      for (const option of options) {
        const start = Date.parse(option.startDate || '')
        if (
          !Number.isFinite(start) ||
          !option.duration ||
          option.duration < 1 ||
          !Number.isInteger(option.duration)
        ) {
          throw new Error('Each iteration needs a start date and a positive number of whole days.')
        }
        if (start < end) throw new Error('Iteration dates cannot overlap.')
        end = start + option.duration * day
      }
    }
  }
  return {...field, name, options}
}

function IssueFieldPicker({
  project,
  selected,
  choose,
}: {
  project: Project
  selected?: Field
  choose: (field?: Field) => void
}) {
  const {data, error} = useResource(() => listIssueFields(project.owner, project.user), project.id)
  if (error) return <Failure text={error} />
  if (!data) return <Busy text="Loading issue fields…" />
  const available = data.filter((row) => !project.fields.some((f) => f.issueFieldId === row.id))
  if (!available.length) return <div>No additional issue fields are available for {project.owner}.</div>
  return (
    <FormControl required>
      <FormControl.Label>Issue field</FormControl.Label>
      <Select
        block
        value={selected?.id ?? ''}
        onChange={(e) => choose(available.find((f) => f.id === e.target.value))}
      >
        <Select.Option value="" disabled>
          Choose a field
        </Select.Option>
        {available.map((f) => (
          <Select.Option key={f.id} value={f.id}>
            {f.name} · {typeLabels[f.type]}
          </Select.Option>
        ))}
      </Select>
      <FormControl.Caption>Values stay in sync with issues owned by {project.owner}.</FormControl.Caption>
    </FormControl>
  )
}

export function FieldDialog({project, live, field, onClose, onSave, onDelete}: Props) {
  const confirm = useConfirm()
  const formId = useId()
  const nameInput = useRef<HTMLInputElement>(null)
  const errorRef = useRef<HTMLDivElement>(null)
  const [name, setName] = useState(field?.name || '')
  const [type, setType] = useState(field?.type || 'TEXT')
  const [choices, setChoices] = useState<Option[]>(() =>
    field && isSelect(type) ? (field.options ?? []) : [{id: '', name: '', color: 'GRAY'}],
  )
  const [schedule, setSchedule] = useState<Option[]>(() =>
    field && type === 'ITERATION'
      ? [...(field.options ?? [])].sort((a, b) => a.startDate!.localeCompare(b.startDate!))
      : [nextIteration([])],
  )
  const [linking, setLinking] = useState(false)
  const [linked, setLinked] = useState<Field>()
  const [busy, setBusy] = useState(false)
  const [unconfirmed, setUnconfirmed] = useState(false)
  const [error, setError] = useState('')
  const shared = !!(field?.isIssueField || field?.issueFieldId)
  const status = field?.name === 'Status' && !shared
  const iteration = type === 'ITERATION'
  const options = iteration ? schedule : choices
  const setOptions = iteration ? setSchedule : setChoices
  const showOptions = !linking && !shared && (iteration || isSelect(type))

  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({block: 'nearest'})
  }, [error])

  function update(index: number, patch: Partial<Option>) {
    setOptions(options.map((o, i) => (index === i ? {...o, ...patch} : o)))
  }

  function move(index: number, step: number) {
    const rows = [...options]
    rows.splice(index + step, 0, ...rows.splice(index, 1))
    setOptions(rows)
  }

  async function removeOption(index: number) {
    const row = options[index]
    if (field && row.id) {
      const count = project.items.filter((i) =>
        String(i.values[field.id] ?? '')
          .split(',')
          .includes(row.id),
      ).length
      if (
        count &&
        !(await confirm({
          title: 'Remove “' + row.name + '”?',
          confirmButtonType: 'danger',
          confirmButtonContent: 'Remove',
          content: 'Saving will clear this value from ' + count + (count === 1 ? ' item.' : ' items.'),
        }))
      )
        return
    }
    setOptions(options.filter((_, i) => i !== index))
  }

  async function commit(remove = false) {
    if (busy || unconfirmed || !project.canUpdate) return
    setError('')
    setBusy(true)
    try {
      let done: boolean
      if (remove && field) {
        const count = project.items.filter((i) => i.values[field.id] != null && i.values[field.id] !== '').length
        if (
          !(await confirm({
            title: (shared ? 'Remove' : 'Delete') + ' “' + field.name + '”?',
            content: shared
              ? 'This removes the field from all project views. Issues keep their values.'
              : 'This permanently deletes the field and its values on ' +
                count +
                (count === 1 ? ' item.' : ' items.'),
            confirmButtonType: 'danger',
            confirmButtonContent: shared ? 'Remove field' : 'Delete field',
          }))
        )
          return
        done = await onDelete(field)
      } else if (linking) {
        if (!linked) throw new Error('Choose an issue field.')
        if (project.fields.some((f) => f.name.toLowerCase() === linked.name.toLowerCase())) {
          throw new Error('This project already has a field named “' + linked.name + '”.')
        }
        done = await onSave(linked, true)
      } else {
        const next = validate(
          {id: field?.id || '', name, type, options: showOptions ? options : undefined},
          project.fields,
        )
        done = await onSave(next, false, false, field)
      }
      if (done) onClose()
      else setError('The field could not be updated. Check your access and try again.')
    } catch (e) {
      if (e instanceof PartialWriteError) setUnconfirmed(true)
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={shared ? field?.name : field ? 'Edit field' : 'Add field'}
      width={showOptions ? 'xlarge' : 'large'}
      initialFocusRef={shared || status ? undefined : nameInput}
      onClose={() => {
        if (!busy) onClose()
      }}
    >
      <form
        id={formId}
        className="field-editor"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          e.stopPropagation()
          if (!shared) void commit()
        }}
        onChange={() => setError('')}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            e.currentTarget.requestSubmit()
          }
        }}
      >
        <fieldset disabled={busy || !project.canUpdate}>
          {!field && live && (
            <SegmentedControl
              aria-label="Field source"
              fullWidth
              onChange={(i) => {
                setError('')
                setLinked(undefined)
                setLinking(i === 1)
              }}
            >
              <SegmentedControl.Button selected={!linking} leadingVisual={ProjectIcon}>
                New project field
              </SegmentedControl.Button>
              <SegmentedControl.Button selected={linking} leadingVisual={IssueOpenedIcon}>
                Existing issue field
              </SegmentedControl.Button>
            </SegmentedControl>
          )}
          {shared ? (
            <div>{project.owner} manages this issue field. Changes to its values apply across projects.</div>
          ) : linking ? (
            <IssueFieldPicker project={project} selected={linked} choose={setLinked} />
          ) : (
            <div className="field-editor-main">
              <FormControl required>
                <FormControl.Label>Field name</FormControl.Label>
                <TextInput
                  block
                  ref={nameInput}
                  readOnly={status}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </FormControl>
              <FormControl disabled={!!field}>
                <FormControl.Label>Field type</FormControl.Label>
                <Select value={type} block onChange={(e) => setType(e.target.value)}>
                  {writableTypes.map((t) => (
                    <Select.Option key={t} value={t}>
                      {typeLabels[t]}
                    </Select.Option>
                  ))}
                </Select>
              </FormControl>
            </div>
          )}
          {showOptions && (
            <div>
              <div className="field-editor-header">
                <strong>{iteration ? 'Iterations' : 'Options'}</strong>
                <Button
                  size="small"
                  type="button"
                  leadingVisual={PlusIcon}
                  onClick={() => {
                    setError('')
                    try {
                      setOptions([
                        ...options,
                        iteration
                          ? nextIteration(options)
                          : {id: '', name: '', color: colors[options.length % colors.length]},
                      ])
                    } catch (e) {
                      setError(message(e))
                    }
                  }}
                >
                  {iteration ? 'Add iteration' : 'Add option'}
                </Button>
              </div>
              {options.map((o, i) => {
                const label = (iteration ? 'Iteration ' : 'Option ') + (i + 1)
                const color = o.color || 'GRAY'
                return (
                  <div key={o.id || 'new-' + i} className="field-editor-row">
                    <div className="field-editor-details">
                      <TextInput
                        block
                        aria-label={label + ' name'}
                        autoFocus={!o.id && i > 0 && i === options.length - 1}
                        placeholder={iteration ? 'Iteration name' : 'Option name'}
                        value={o.name}
                        onChange={(e) => update(i, {name: e.target.value})}
                      />
                      {iteration ? (
                        <div className="field-editor-dates">
                          <TextInput
                            aria-label={label + ' start date'}
                            type="date"
                            block
                            value={o.startDate || ''}
                            onChange={(e) => update(i, {startDate: e.target.value})}
                          />
                          <TextInput
                            aria-label={label + ' duration in days'}
                            type="number"
                            min={1}
                            block
                            value={o.duration ?? ''}
                            onChange={(e) =>
                              update(i, {duration: e.target.value ? Number(e.target.value) : undefined})
                            }
                          />
                          <span>days</span>
                        </div>
                      ) : (
                        <div className="field-editor-color">
                          <i style={{background: tint(color)}} />
                          <Select
                            aria-label={label + ' color'}
                            value={color}
                            block
                            onChange={(e) => update(i, {color: e.target.value})}
                          >
                            {colors.map((c) => (
                              <Select.Option key={c} value={c}>
                                {c[0] + c.slice(1).toLowerCase()}
                              </Select.Option>
                            ))}
                          </Select>
                        </div>
                      )}
                      {!iteration && (
                        <div className="field-editor-description">
                          <TextInput
                            block
                            aria-label={label + ' description'}
                            placeholder="Description (optional)"
                            value={o.description || ''}
                            onChange={(e) => update(i, {description: e.target.value})}
                          />
                        </div>
                      )}
                    </div>
                    <div className="field-editor-actions">
                      {!iteration && (
                        <>
                          <IconButton
                            type="button"
                            size="small"
                            variant="invisible"
                            icon={ChevronUpIcon}
                            disabled={!i}
                            aria-label={'Move ' + label + ' up'}
                            onClick={() => move(i, -1)}
                          />
                          <IconButton
                            type="button"
                            size="small"
                            variant="invisible"
                            icon={ChevronDownIcon}
                            disabled={i === options.length - 1}
                            aria-label={'Move ' + label + ' down'}
                            onClick={() => move(i, 1)}
                          />
                        </>
                      )}
                      <IconButton
                        type="button"
                        size="small"
                        variant="invisible"
                        icon={TrashIcon}
                        aria-label={'Remove ' + label}
                        onClick={() => void removeOption(i)}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </fieldset>
        {error && (
          <div ref={errorRef} className="field-editor-error">
            <Failure text={error} />
          </div>
        )}
      </form>
      <Dialog.Footer className="field-editor-footer">
        {field && !status && project.canUpdate && !unconfirmed && (
          <Button
            className="field-editor-delete"
            variant="danger"
            disabled={busy}
            onClick={() => void commit(true)}
          >
            {shared ? 'Remove field' : 'Delete field'}
          </Button>
        )}
        <Button disabled={busy} onClick={onClose}>
          {shared || unconfirmed || !project.canUpdate ? 'Close' : 'Cancel'}
        </Button>
        {!unconfirmed && !shared && project.canUpdate && (
          <Button
            type="submit"
            form={formId}
            variant="primary"
            loading={busy}
            disabled={busy || (linking && !linked)}
          >
            {field ? 'Save changes' : 'Add field'}
          </Button>
        )}
      </Dialog.Footer>
    </Dialog>
  )
}
