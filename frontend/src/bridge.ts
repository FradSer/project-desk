import {Desktop} from './mygo'

export let access = 'unknown'
export const projectScopeMessage =
  'Your GitHub CLI needs Projects access. Run gh auth refresh -h github.com -s read:project to view projects, or use -s project to edit them.'

type Envelope<T> = {data?: T; errors?: {type?: string; message: string}[]}

export async function graphql<T>(
  query: string,
  variables: Record<string, unknown> = {},
  signal?: AbortSignal,
): Promise<T> {
  const send = signal ? Desktop.graphQL.with({signal}) : Desktop.graphQL
  const response = await send(JSON.stringify({query, variables}))
  signal?.throwIfAborted()
  access = response.access
  const {data, errors} = JSON.parse(response.body) as Envelope<T>
  if (errors?.length) {
    if (errors.some((e) => e.type === 'INSUFFICIENT_SCOPES' && e.message.includes('project')))
      throw new Error(projectScopeMessage)
    throw new Error([...new Set(errors.map((e) => e.message))].slice(0, 3).join('\n'))
  }
  if (!data) throw new Error('GitHub returned no data.')
  return data
}
