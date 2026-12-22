import {
  PROCESS_START_TIME_TOLERANCE_MS,
  readProcessStartTimeMs
} from '../runtime/agent-session/ownership/agent-session-process-identity-probe'

let ownStart: Promise<number | null> | undefined

/** This process's start as the OS reports it; its uptime would leave out the time the computer slept. */
export function ownAeroProcessStart(): Promise<number | null> {
  ownStart ??= readProcessStartTimeMs(process.pid).catch(() => null)
  return ownStart
}

/** Whether a live `pid` provably belongs to another process than the one that started at `startedAt`. */
export async function isReusedAeroPid(
  pid: number,
  startedAt: number | null | undefined
): Promise<boolean> {
  if (typeof startedAt !== 'number') {
    return false
  }
  const observed = await readProcessStartTimeMs(pid).catch(() => null)
  return observed !== null && Math.abs(observed - startedAt) > PROCESS_START_TIME_TOLERANCE_MS
}
