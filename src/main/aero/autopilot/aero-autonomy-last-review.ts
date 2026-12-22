import { join } from 'node:path'
import { z } from 'zod'
import type { AeroArming } from '../../../shared/aero/aero-autonomy-arming'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'
import { readGuardedFile } from '../aero-workspace-files'
import { aeroAutonomyRepoKey } from '../autonomy/aero-policy-pins'

const Values = lazyZodSchema(() => z.record(z.string(), z.string()))
const LastReview = lazyZodSchema(() =>
  z.strictObject({ version: z.literal(1), shared: Values, projects: z.record(z.string(), Values) })
)
type LastReview = z.infer<typeof LastReview>

const pathOf = (root: string) => join(root, 'last-review.json')

function valuesOf(arming: AeroArming): LastReview {
  const { weeklyPct, temporary, freePct, approvedUntil, spendCaps, spendResetAt, opener } = arming
  const texts = (values: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(values).map(([key, value]) => [key, JSON.stringify(value)]))
  return {
    version: 1,
    shared: texts({
      weeklyPct,
      temporary,
      freePct,
      approvedUntil,
      'spendCaps.daily': spendCaps.daily,
      'spendCaps.agent': spendCaps.agent,
      'spendCaps.loop': spendCaps.loop,
      spendResetAt,
      opener
    }),
    projects: Object.fromEntries(
      arming.projects.map(({ path, level, limits, curator, suggests, policy }) => [
        aeroAutonomyRepoKey(path),
        {
          ...texts({
            level,
            limits,
            curator,
            // Left out while off, so a review from before this switch existed shows no change.
            ...(suggests ? { suggests } : {}),
            policy: policy.state
          }),
          ...(policy.state === 'valid'
            ? Object.fromEntries(policy.facts.map(({ key, value }) => [`policy.${key}`, value]))
            : {})
        }
      ])
    )
  }
}

/**
 * Marks what differs from the last review. Any process can rewrite that file, so this only helps the
 * owner to look: nothing is decided from it, and a file that cannot be used counts as no review.
 */
export async function markAeroArmingChanges(root: string, arming: AeroArming): Promise<AeroArming> {
  let last: LastReview
  try {
    const reading = await readGuardedFile(root, pathOf(root))
    last = LastReview.parse(JSON.parse(reading.status === 'read' ? reading.text : ''))
  } catch {
    return arming
  }
  const now = valuesOf(arming)
  const changes = (values: Record<string, string>, before: Record<string, string> = {}) =>
    Object.keys(values).filter((key) => values[key] !== before[key])
  return {
    ...arming,
    changed: changes(now.shared, last.shared),
    projects: arming.projects.map((project) => {
      const key = aeroAutonomyRepoKey(project.path)
      return { ...project, changed: changes(now.projects[key], last.projects[key]) }
    })
  }
}

export async function rememberAeroReview(root: string, arming: AeroArming): Promise<void> {
  try {
    await writePluginFileAtomically(pathOf(root), JSON.stringify(valuesOf(arming), null, 2), {
      mode: 0o600
    })
  } catch (error) {
    console.warn('[aero] The last review could not be saved to compare with', error)
  }
}
