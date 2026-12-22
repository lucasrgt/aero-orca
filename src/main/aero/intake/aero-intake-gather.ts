import { join } from 'node:path'
import {
  aeroFollowupSignals,
  aeroIssueSignals,
  aeroOverviewSignal,
  aeroTodoSignals,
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

export type AeroIssueList = { repository: string; issues: AeroGitHubIssue[] }

/** The open issues of the project's GitHub repository, read with the owner's own `gh` login. */
export async function readAeroIssues(
  root: string,
  limit: number,
  label = ''
): Promise<AeroIssueList> {
  const { repository } = await readAeroAutopilotRemote(root)
  const text = await aeroEvaluationGitHub(root, repository, [
    'issue',
    'list',
    '--state',
    'open',
    '--json',
    'number,title,body,labels,author',
    '--limit',
    String(limit),
    ...(label ? [`--label=${label}`] : [])
  ])
  return { repository, issues: parseAeroGitHubIssues(repository, text) }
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
      const found = await readIssues(root, 50)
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
