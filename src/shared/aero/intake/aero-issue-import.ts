import { aeroEffortFromLabels } from '../aero-autopilot-effort'
import { aeroIssueReference } from './aero-card-issue'
import {
  aeroIssueMarker,
  aeroIssueSource,
  clipAeroText,
  hasAeroIssueLabel,
  isAeroTrustedAuthor,
  type AeroGitHubIssue
} from './aero-intake-signals'
import { isAeroSourceKnown, type AeroIntakeCard, type AeroSuggestion } from './aero-suggest-plan'

export type AeroIssueImportPlan = {
  cards: AeroSuggestion[]
  /** Issues already on the board, made from a card, or dismissed before. Their cards are never changed. */
  known: number
  /** Labelled issues left out because of who opened them. */
  untrusted: { number: number; author: string }[]
}

/** autopilot.rs `import_github`: the labelled issues of trusted authors that no card comes from yet. */
export function planAeroIssueImport(
  repository: string,
  issues: readonly AeroGitHubIssue[],
  policy: { trusted_authors: readonly string[]; github_label: string },
  cards: readonly AeroIntakeCard[],
  dismissed: readonly string[]
): AeroIssueImportPlan {
  const plan: AeroIssueImportPlan = { cards: [], known: 0, untrusted: [] }
  for (const issue of issues.filter((entry) => hasAeroIssueLabel(entry, policy.github_label))) {
    const source = aeroIssueSource(repository, issue.number),
      marker = aeroIssueMarker(repository, issue.number)
    if (!isAeroTrustedAuthor(issue.author, repository, policy.trusted_authors)) {
      plan.untrusted.push({ number: issue.number, author: issue.author })
    } else if (
      aeroIssueReference(issue.body) !== undefined ||
      isAeroSourceKnown({ source, marker }, [...cards, ...plan.cards.map(asCard)], dismissed)
    ) {
      plan.known++
    } else {
      const effort = aeroEffortFromLabels(issue.labels)
      plan.cards.push({
        title: clipAeroText(issue.title, 200) || `Issue #${issue.number}`,
        desc: `${marker}\n${issue.url}\nLabels: ${issue.labels.join(', ')}\n\n${clipAeroText(issue.body, 20_000)}`,
        reason: `Issue #${issue.number}, opened by ${issue.author} and labelled “${policy.github_label}”.`,
        source,
        marker,
        ...(effort ? { effort } : {})
      })
    }
  }
  return plan
}

const asCard = ({ title, desc, source }: AeroSuggestion): AeroIntakeCard => ({
  title,
  desc,
  source,
  suggested: true,
  done: false
})
