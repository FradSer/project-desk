import {expect, test} from 'bun:test'
import {renderToStaticMarkup} from 'react-dom/server'
import {sample} from './demo'
import {DeskContext, type useDesk} from './desk'
import type {Project} from './model'
import {projectChanges, Settings} from './ProjectPanels'

test('Project edits preserve unrelated refreshed fields and reject changes to the same field', () => {
  const edits = {title: {original: 'Old', value: ' New '}, readme: {original: 'A', value: 'B'}}
  expect(projectChanges({title: 'Old', readme: 'B', shortDescription: 'Remote'}, edits)).toEqual({title: 'New'})
  expect(() => projectChanges({title: 'Old', readme: 'Remote'}, edits)).toThrow('changed')
})

test('Settings respect project permissions and keep GitHub actions out of the local sample', () => {
  function actions(live: boolean, overrides: Partial<Project> = {}) {
    const value = {p: {...sample(), ...overrides}, live} as ReturnType<typeof useDesk>
    const html = renderToStaticMarkup(
      <DeskContext.Provider value={value}>
        <Settings />
      </DeskContext.Provider>,
    )
    return Array.from(html.matchAll(/<button\b[^>]*>(.*?)<\/button>/gs), ([, text]) =>
      text.replace(/<[^>]+>/g, ''),
    )
  }

  const local = actions(false)
  expect(local).toContain('Make template')
  expect(local).not.toContain('Manage access')
  expect(local).not.toContain('Delete this project')

  const viewer = actions(true, {canUpdate: false})
  expect(viewer).toContain('Make a copy')
  expect(viewer).not.toContain('Make template')
  expect(viewer).not.toContain('Make public')
  expect(viewer).not.toContain('Delete this project')

  const owner = actions(true, {canClose: false})
  expect(owner).toContain('Delete this project')
  expect(owner).not.toContain('Close project')
  expect(actions(true, {closed: true, canReopen: false})).not.toContain('Reopen project')
})
