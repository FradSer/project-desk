import suggest from '../../resources/ghpm/skills/ghpm-suggest/SKILL.md?raw'
import init from '../../resources/ghpm/skills/ghpm-init/SKILL.md?raw'
import status from '../../resources/ghpm/skills/ghpm-status/SKILL.md?raw'
import view from '../../resources/ghpm/skills/ghpm-view/SKILL.md?raw'
import issue from '../../resources/ghpm/skills/ghpm-issue/SKILL.md?raw'
import plan from '../../resources/ghpm/skills/ghpm-work/references/plan.md?raw'
import clarify from '../../resources/ghpm/skills/ghpm-work/references/clarify.md?raw'
import format from '../../resources/ghpm/skills/ghpm-shared/references/format.md?raw'
import type {GhpmCommand} from './ghpm'

// Only include the planning guidance. The desktop owns project access, storage and approvals.
function excerpt(source: string, from: string, until: string) {
  const start = source.indexOf(from)
  const end = source.indexOf(until, start)
  if (start < 0 || end < 0) throw Error('The bundled ghpm instructions are incomplete.')
  return source.slice(start, end).trim()
}

// A typed slash command opens the local report. The agent can also use the
// corresponding guidance with project tools, without running any CLI commands.
export function skillGuide(id: GhpmCommand['id']) {
  switch (id) {
    case 'ghpm-init':
      return [
        'Inspect the project, fields, options and views. Describe the existing setup and gaps. Use this reporting checklist.',
        excerpt(init, 'Fields: ', 'Config:'),
      ].join('\n')
    case 'ghpm-status':
      return [
        'Group by status, then check owners, priorities and dates within the requested scope. Include uncategorized work.',
        excerpt(status, '#### Component Health', '#### Team Workload'),
        'Use exact counts and actual field names. Cite specific risks and decisions.',
      ].join('\n')
    case 'ghpm-view':
      return [
        'Get saved views, match a unique name, then search or group within that view. Use the project when none is requested.',
        excerpt(view, '5. If arguments provided', '6. If no view matches'),
      ].join('\n')
    case 'ghpm-suggest':
      return [
        excerpt(suggest, '### Phase 2: Reason and Suggest', '### Phase 3:'),
        excerpt(format, '## Item References', '## Counts'),
        'Recommend an open item supported by project evidence. Cite its number and explain why it fits the user’s constraint. Say if no item fits.',
      ].join('\n')
    case 'ghpm-work':
      return [
        'Draft a work plan for the requested item or the single selected item. Clarify ambiguous targets. Include acceptance criteria and verification steps. Leave all changes to the user.',
        excerpt(clarify, '2. **Evaluate clarity**', 'If clear and actionable'),
        excerpt(plan, '2. **Draft a plan**', '> **Prompt**'),
      ].join('\n')
    case 'ghpm-issue':
      return [
        excerpt(issue, '2. **Title and body**', ' Ask for an optional body'),
        'The editor collects the optional body. Return a short plain title on the first line and a proposed Markdown description with acceptance criteria below it. Leave the repository, labels and field settings to the user.',
      ].join('\n')
  }
}

export function ghpmInstructions(command: GhpmCommand) {
  if (command.local) throw Error('Run this command locally in the Skills menu.')
  return skillGuide(command.id)
}
