import type { AeroIssueImportResult } from '../../../shared/aero/intake/aero-intake-panel'
import {
  AERO_IMPORT_LIMIT,
  planAeroIssueImport
} from '../../../shared/aero/intake/aero-issue-import'
import { allowsAeroSuggestions } from '../../../shared/aero/intake/aero-suggest-plan'
import { reserveAeroAutopilotStart } from '../autopilot/aero-autopilot-run-control'
import { addAeroIntakeCards } from './aero-intake-board'
import type { readAeroIssues } from './aero-intake-gather'
import {
  isAeroRunInTheWay,
  readAeroIntakeView,
  type AeroIntakeSources,
  type AeroIntakeView
} from './aero-intake-view'

/** Why an import is refused, or undefined. It spends no quota, so no credit gate applies. */
function refusalOf({ snapshot, intake }: AeroIntakeView): string | undefined {
  if (snapshot.paused) {
    return 'Resume unattended work before importing issues'
  }
  if (snapshot.control.stop.engaged) {
    return 'Aero autonomy is stopped'
  }
  if (!allowsAeroSuggestions(snapshot.grant)) {
    return 'Authorize this project at “suggest” or above before importing issues'
  }
  if (intake.problem) {
    return `The project policy does not allow it (${intake.problem.detail ?? intake.problem.code})`
  }
  return intake.fileExists && intake.policy.sources.includes('github')
    ? undefined
    : 'The project policy does not list “github” as a source of work'
}

async function allowed(sources: AeroIntakeSources, root: string): Promise<AeroIntakeView> {
  const view = await readAeroIntakeView(sources, root)
  const refusal = refusalOf(view)
  if (refusal) {
    throw new Error(refusal)
  }
  return view
}

/** The owner asked for the labelled issues. Reads GitHub and writes only new suggested cards. */
export async function importAeroIssues(
  sources: AeroIntakeSources & { readIssues: typeof readAeroIssues },
  root: string
): Promise<AeroIssueImportResult> {
  const { intake } = await allowed(sources, root)
  if (await isAeroRunInTheWay(sources.dataDirectory)) {
    throw new Error('A run is in progress; import the issues when it ends')
  }
  const release = reserveAeroAutopilotStart()
  try {
    const label = intake.policy.github_label
    const { repository, issues } = await sources.readIssues(root, AERO_IMPORT_LIMIT, label)
    const current = await allowed(sources, root)
    const plan = await addAeroIntakeCards(root, current.board, 'github', sources.now(), (cards) =>
      planAeroIssueImport(repository, issues, current.intake.policy, cards, current.dismissed)
    )
    return {
      repository,
      created: plan.cards.length,
      known: plan.known,
      untrusted: plan.untrusted,
      truncated: issues.length >= AERO_IMPORT_LIMIT
    }
  } finally {
    release()
  }
}
