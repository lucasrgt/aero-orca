import { realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import {
  absentAeroAutopilotReading,
  parseAeroAutopilotPolicy,
  type AeroAutopilotPolicy
} from '../../../shared/aero/aero-autopilot-policy'
import {
  aeroAutopilotPolicyPath,
  readAeroAutopilotPolicyFile
} from '../data-store/aero-data-location'
import { runAeroAutopilotGit } from './aero-autopilot-git'

const FULL_SHA = /^[0-9a-f]{40}$/

/** The policy file's path as git sees it from `root`, or undefined when it lives outside the repo. */
async function trackedPolicyPath(root: string): Promise<string | undefined> {
  const file = await aeroAutopilotPolicyPath(root)
  const base = await realpath(root)
  // the file may not exist yet: its folder is what can be resolved
  const real = join(
    await realpath(dirname(file)).catch(() => dirname(file)),
    file.slice(dirname(file).length + 1)
  )
  const path = relative(base, real)
  return path === '' || path.startsWith('..') || isAbsolute(path)
    ? undefined
    : path.split(sep).join('/')
}

/**
 * autopilot_merge.rs `apply_base_policy_at`: the `[merge]` section decides how a delivery is merged, and
 * the working tree's copy of the policy is the one place a later change could loosen it. So when the
 * ledger names the commit the run was cut from and that commit tracks the policy file, its copy decides;
 * otherwise (no base commit on record, a vault outside the repo, a file never committed) the working
 * tree's file is used. A base commit that cannot be read, or a policy there that does not parse, refuses.
 * The base branch still comes from the working tree's policy, as in AeroFortress.
 */
export async function readAeroExternalMergePolicy(
  root: string,
  baseSha: string | undefined
): Promise<AeroAutopilotPolicy> {
  const file = await readAeroAutopilotPolicyFile(root)
  if (file.status === 'skipped') {
    throw new Error(`The Autopilot policy could not be read: ${file.reason}`)
  }
  const reading = file.status === 'read' ? parseAeroAutopilotPolicy(file.text) : undefined
  if (reading && !reading.valid) {
    throw new Error(
      `The Autopilot policy is invalid, so the merge strategy is unknown: ${reading.errors.join('; ')}`
    )
  }
  const policy = (reading ?? absentAeroAutopilotReading()).policy
  const path =
    baseSha !== undefined && FULL_SHA.test(baseSha) ? await trackedPolicyPath(root) : undefined
  if (baseSha === undefined || path === undefined) {
    return policy
  }
  const git = async (args: string[], why: string): Promise<string> => {
    try {
      return await runAeroAutopilotGit(root, args)
    } catch (error) {
      throw new Error(
        `${why} (${error instanceof Error ? error.message.split('\n')[0] : String(error)})`,
        { cause: error }
      )
    }
  }
  await git(
    ['cat-file', '-e', `${baseSha}^{commit}`],
    'The base commit of the run is not available, so its merge policy cannot be read'
  )
  const tracked = await git(
    ['ls-tree', '--name-only', baseSha, '--', `./${path}`],
    'Could not look for the policy at the base commit'
  )
  if (tracked.trim() === '') {
    return policy
  }
  const text = await git(
    ['show', `${baseSha}:./${path}`],
    'Could not read the policy at the base commit'
  )
  const base = parseAeroAutopilotPolicy(text)
  if (!base.valid) {
    throw new Error(
      `The policy at the base commit is not valid (${base.errors.join('; ')}), so the merge strategy is unknown`
    )
  }
  return { ...policy, merge: base.policy.merge }
}
