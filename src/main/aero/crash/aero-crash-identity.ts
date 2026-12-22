import os from 'node:os'
import {
  redactAeroCrashText,
  type AeroCrashIdentity
} from '../../../shared/aero/aero-crash-redaction'
import type { CrashReportCreateInput } from '../../../shared/crash-reporting/crash-reporting'

export function aeroCrashIdentity(): AeroCrashIdentity {
  const usernames = [process.env.USERNAME, process.env.USER, process.env.LOGNAME]
  try {
    usernames.push(os.userInfo().username)
  } catch {
    // An account with no passwd entry has only its environment names.
  }
  return {
    homeDirectory: os.homedir(),
    usernames: [...new Set(usernames.filter((name): name is string => Boolean(name)))],
    hostname: os.hostname()
  }
}

/** Upstream keeps 4,000 characters at most, so nothing it would show is lost. */
const MAX_SCANNED = 16_000

/** Redacts a string of any length: what lies past the limit is dropped, never kept unscanned. */
function redactValue(value: string, identity: AeroCrashIdentity): string {
  if (value.length <= MAX_SCANNED) {
    return redactAeroCrashText(value, identity)
  }
  const kept = value.slice(0, MAX_SCANNED)
  // A word cut in half could hide half a token from every pattern.
  const end = Math.max(kept.lastIndexOf(' '), kept.lastIndexOf('\n'))
  return `${redactAeroCrashText(kept.slice(0, Math.max(end, 0)), identity)}...`
}

/** Runs before upstream's redaction, which cuts a path at its first space and leaves the rest. */
export function redactAeroCrashDetails(
  details: Record<string, unknown>,
  identity: AeroCrashIdentity = aeroCrashIdentity()
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(details).map(([key, value]) => [
      key,
      typeof value === 'string' ? redactValue(value, identity) : value
    ])
  )
}

export function redactAeroCrashInput(
  input: CrashReportCreateInput,
  identity: AeroCrashIdentity = aeroCrashIdentity()
): CrashReportCreateInput {
  return {
    ...input,
    details: redactAeroCrashDetails(input.details, identity),
    breadcrumbs: input.breadcrumbs?.map((breadcrumb) => ({
      ...breadcrumb,
      name: redactValue(breadcrumb.name, identity),
      ...(breadcrumb.data ? { data: redactAeroCrashDetails(breadcrumb.data, identity) } : {})
    }))
  }
}
