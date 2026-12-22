import { aeroAutopilotGitHubCredentialArgs } from './aero-autopilot-delivery'
import { runAeroAutopilotGit } from './aero-autopilot-git'
import { copyAeroAutopilotGitIdentity } from './aero-autopilot-run-context'

/** A private clone of the project with one worktree on the approved base, for the agent alone. */
export async function createAeroAutopilotWorktree(input: {
  source: string
  seed: string
  worktree: string
  base: string
  branch: string
  pushUrl: string
  signal: AbortSignal
  /** Refuses a project or host file that changed while it was copied. */
  intact: () => Promise<void>
}): Promise<void> {
  const { source, seed, worktree, base, branch, signal } = input
  await runAeroAutopilotGit(source, [
    'clone',
    '--no-local',
    '--no-hardlinks',
    '--no-checkout',
    '--',
    source,
    seed
  ])
  await input.intact()
  signal.throwIfAborted()
  await runAeroAutopilotGit(seed, ['remote', 'remove', 'origin'])
  await runAeroAutopilotGit(seed, [
    ...(await aeroAutopilotGitHubCredentialArgs()),
    'fetch',
    input.pushUrl,
    base
  ])
  signal.throwIfAborted()
  await copyAeroAutopilotGitIdentity(source, seed)
  await runAeroAutopilotGit(seed, ['config', '--local', 'gc.auto', '0'])
  await runAeroAutopilotGit(seed, [
    'config',
    '--local',
    'core.hooksPath',
    process.platform === 'win32' ? 'NUL' : '/dev/null'
  ])
  await runAeroAutopilotGit(seed, ['worktree', 'add', '-b', branch, worktree, base])
}
