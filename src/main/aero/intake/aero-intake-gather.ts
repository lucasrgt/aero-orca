import { join } from 'node:path'
import {
  aeroFollowupSignals,
  aeroIssueSignals,
  aeroOverviewSignal,
  aeroTodoSignals,
  aeroTrustedAuthors,
  parseAeroGitHubIssues,
  type AeroGitHubIssue,
  type AeroIntakeSignal
} from '../../../shared/aero/intake/aero-intake-signals'
import { readGuardedFile } from '../aero-workspace-files'
import { readAeroAutopilotRemote } from '../autopilot/aero-autopilot-delivery'
import { aeroEvaluationGitHub } from '../autopilot/aero-autopilot-evaluation-github'
import { runAeroAutopilotGit } from '../autopilot/aero-autopilot-git'
import type { AeroIntakeBoardCard } from './aero-intake-board'
import type { AeroIntakePolicy } from './aero-intake-policy'

const READMES = ['README.md', 'readme.md', 'README', 'README.txt']
const MANIFESTS = [
  'package.json',
  'Cargo.toml',
  'pubspec.yaml',
  'pyproject.toml',
  'go.mod',
  'composer.json',
  'pom.xml',
  'build.gradle'
]

const ISSUES_PER_READ = 50
const MAX_AUTHORS = 10
/** Fifty issues of GitHub's largest size, escaped as JSON. */
const MAX_ISSUE_BYTES = 20 * 1024 * 1024

export type AeroIssueList = {
  repository: string
  issues: AeroGitHubIssue[]
  /** GitHub may hold more of them than were read. */
  truncated: boolean
}

/**
 * The open issues of the project's GitHub repository, read with the owner's own `gh` login. Each
 * trusted author is asked for alone, so issues of strangers cannot crowd theirs out. With a label
 * there is one more read for anyone's, which only serves to name what an import leaves out.
 */
export async function readAeroIssues(
  root: string,
  trusted: readonly string[],
  label = ''
): Promise<AeroIssueList> {
  const { repository } = await readAeroAutopilotRemote(root)
  const read = async (...filters: string[]) =>
    parseAeroGitHubIssues(
      repository,
      await aeroEvaluationGitHub(
        root,
        repository,
        [
          'issue',
          'list',
          '--state',
          'open',
          '--json',
          'number,title,body,labels,author',
          '--limit',
          String(ISSUES_PER_READ),
          ...filters,
          ...(label ? [`--label=${label}`] : [])
        ],
        { maxOutputBytes: MAX_ISSUE_BYTES }
      )
    )
  const authors = aeroTrustedAuthors(repository, trusted)
  const lists = await Promise.all([
    ...authors.slice(0, MAX_AUTHORS).map((author) => read(`--author=${author}`)),
    ...(label
      ? [
          read().catch((error: unknown) => {
            console.warn('[aero] The issues of other authors could not be listed', error)
            return []
          })
        ]
      : [])
  ])
  const issues = new Map(lists.flat().map((issue) => [issue.number, issue]))
  return {
    repository,
    issues: [...issues.values()].toSorted((a, b) => b.number - a.number),
    truncated: authors.length > MAX_AUTHORS || lists.some(({ length }) => length >= ISSUES_PER_READ)
  }
}

async function firstFile(root: string, names: readonly string[]) {
  for (const name of names) {
    const reading = await readGuardedFile(root, join(root, name)).catch(() => null)
    if (reading?.status === 'read') {
      return { name, text: reading.text }
    }
  }
  return undefined
}

/** autopilot_suggest.rs `gather`. A signal that cannot be read is left out; issues also say why. */
export async function gatherAeroSignals(
  root: string,
  { policy, fileExists }: AeroIntakePolicy,
  cards: readonly AeroIntakeBoardCard[],
  readIssues: typeof readAeroIssues
): Promise<{ signals: AeroIntakeSignal[]; issuesError: string }> {
  const git = (...args: string[]) => runAeroAutopilotGit(root, args).catch(() => '')
  let issues: AeroIntakeSignal[] = [],
    issuesError = ''
  if (!fileExists || policy.sources.includes('github')) {
    try {
      const found = await readIssues(root, policy.trusted_authors)
      issues = aeroIssueSignals(found.repository, found.issues, policy)
    } catch (error) {
      issuesError = error instanceof Error ? error.message : String(error)
    }
  }
  return {
    signals: [
      ...issues,
      ...aeroFollowupSignals(cards),
      // `git grep` also exits with an error when nothing matches.
      ...aeroTodoSignals(
        await git(
          '-c',
          'core.quotePath=false',
          'grep',
          '-n',
          '-I',
          '--no-color',
          '-E',
          'TODO|FIXME'
        )
      ),
      ...aeroOverviewSignal({
        readme: (await firstFile(root, READMES))?.text ?? '',
        manifest: await firstFile(root, MANIFESTS),
        log: await git('log', '--no-color', '--oneline', '-n', '25'),
        files: await git('-c', 'core.quotePath=false', 'ls-files')
      })
    ],
    issuesError
  }
}
