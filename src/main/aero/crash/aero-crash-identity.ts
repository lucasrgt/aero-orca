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

/** Runs before upstream's redaction, which cuts a path at its first space and leaves the rest. */
export function redactAeroCrashDetails(
  details: Record<string, unknown>,
  identity: AeroCrashIdentity = aeroCrashIdentity()
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(details).map(([key, value]) => [
      key,
      typeof value === 'string' ? redactAeroCrashText(value, identity) : value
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
      name: redactAeroCrashText(breadcrumb.name, identity),
      ...(breadcrumb.data ? { data: redactAeroCrashDetails(breadcrumb.data, identity) } : {})
    }))
  }
}
