import suggest from '../../resources/ghpm/skills/ghpm-suggest/SKILL.md?raw'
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

export function ghpmInstructions({id}: GhpmCommand) {
  switch (id) {
    case 'ghpm-suggest':
      return [
        excerpt(suggest, '### Phase 2: Reason and Suggest', '### Phase 3:'),
        excerpt(format, '## Item References', '## Counts'),
        'Recommend an open item from the snapshot. Cite its number and explain why it fits the user’s constraint. Only use the actual project statuses and facts present in the snapshot. Say if no item fits.',
      ].join('\n')
    case 'ghpm-work':
      return [
        'Draft a work plan for the requested item, or the only item in the snapshot. Clarify ambiguous targets. Include acceptance criteria and verification steps. Leave all changes to the user.',
        excerpt(clarify, '2. **Evaluate clarity**', 'If clear and actionable'),
        excerpt(plan, '2. **Draft a plan**', '> **Prompt**'),
      ].join('\n')
    case 'ghpm-issue':
      return [
        excerpt(issue, '2. **Title and body**', ' Ask for an optional body'),
        'The editor collects the optional body. Return a short plain title on the first line and a proposed Markdown description with acceptance criteria below it. Leave the repository, labels and field settings to the user.',
      ].join('\n')
    default:
      throw Error('Run this command locally in the Skills menu.')
  }
}
