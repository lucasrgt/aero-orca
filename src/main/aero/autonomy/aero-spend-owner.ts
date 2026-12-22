import { hostname } from 'node:os'
import type { AeroSpendEntry } from '../../../shared/aero/aero-spend'

export const aeroSpendOwner = (): NonNullable<AeroSpendEntry['owner']> => ({
  pid: process.pid,
  host: hostname(),
  platform: process.platform
})

/** Only a certain answer counts: any other failure means the process may still run. */
function isGone(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ESRCH'
  }
}

/** Ends the runs whose app has ended. They keep counting at their limit until midnight or a reset. */
export function closeDeadAeroSpend(entries: AeroSpendEntry[]): AeroSpendEntry[] {
  const here = aeroSpendOwner()
  return entries.map((entry) =>
    entry.usd === null &&
    !entry.settled &&
    entry.owner?.host === here.host &&
    entry.owner.platform === here.platform &&
    isGone(entry.owner.pid)
      ? { ...entry, settled: true }
      : entry
  )
}
