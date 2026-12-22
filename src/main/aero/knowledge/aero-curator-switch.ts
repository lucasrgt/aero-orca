import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { withFileTransactionLock } from '../../filesystem/file-transaction-lock'
import { writeGuardedAeroAuthorityFile } from '../autonomy/aero-authority-guard'
import { readAeroAuthorityFile } from '../autonomy/aero-authority-memory'
import { openAeroAutonomyDirectory } from '../autonomy/aero-autonomy-store'

const Curators = lazyZodSchema(() =>
  z.strictObject({
    version: z.literal(1),
    /** By the autonomy grant key. */
    enabled: z.record(z.string(), z.literal(true))
  })
)

/** The projects whose chats the curator watches, from this process's own copy of the file. */
export async function readAeroCuratorProjects(dataDirectory: string): Promise<Set<string>> {
  const { root } = await openAeroAutonomyDirectory(dataDirectory)
  const reading = await readAeroAuthorityFile(root, 'curator-switch')
  if (reading.status === 'missing') {
    return new Set()
  }
  if (reading.status !== 'read') {
    throw new Error('The curator switch cannot be read')
  }
  return new Set(Object.keys(Curators.parse(JSON.parse(reading.text)).enabled))
}

export async function setAeroCuratorEnabled(
  dataDirectory: string,
  project: string,
  enabled: boolean
): Promise<void> {
  const { root, assertRoot } = await openAeroAutonomyDirectory(dataDirectory)
  await withFileTransactionLock(join(root, 'curator-switch'), async () => {
    const projects = await readAeroCuratorProjects(dataDirectory)
    if (enabled) {
      projects.add(project)
    } else {
      projects.delete(project)
    }
    await assertRoot()
    const next = {
      version: 1,
      enabled: Object.fromEntries([...projects].map((key) => [key, true]))
    }
    await writeGuardedAeroAuthorityFile(root, 'curator-switch', JSON.stringify(next, null, 2))
  })
}
