import type { AeroUpdateStatus } from '../../../shared/aero/updates/aero-update-status'

export type AeroStagedRecord = { sha: string; version: string; builtAt: number }
export type AeroBuildRecord = {
  state: 'building' | 'failed' | 'done'
  sha?: string
  error?: string
  startedAt: number
}

const SHA = /^[0-9a-f]{40}$/

/** Reads the commit a `git ls-remote <url> <ref>` printed for exactly that ref. */
export function parseRemoteHead(stdout: string, ref: string): string | null {
  for (const line of stdout.split(/\r?\n/)) {
    const [sha, name] = line.trim().split(/\s+/)
    if (name === ref && SHA.test(sha ?? '')) {
      return sha
    }
  }
  return null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function parseBuildState(value: unknown): AeroBuildRecord['state'] | null {
  return value === 'building' || value === 'failed' || value === 'done' ? value : null
}

function parseJson(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text)
    return isRecord(value) ? value : null
  } catch {
    return null
  }
}

export function parseStagedRecord(text: string): AeroStagedRecord | null {
  const value = parseJson(text)
  if (!value || typeof value.sha !== 'string' || !SHA.test(value.sha)) {
    return null
  }
  return {
    sha: value.sha,
    version: typeof value.version === 'string' ? value.version : '',
    builtAt: typeof value.builtAt === 'number' ? value.builtAt : 0
  }
}

export function parseBuildRecord(text: string): AeroBuildRecord | null {
  const value = parseJson(text)
  const state = value ? parseBuildState(value.state) : null
  if (!value || state === null) {
    return null
  }
  return {
    state,
    sha: typeof value.sha === 'string' ? value.sha : undefined,
    error: typeof value.error === 'string' ? value.error : undefined,
    startedAt: typeof value.startedAt === 'number' ? value.startedAt : 0
  }
}

export type AeroUpdateFacts = {
  packaged: boolean
  platform: NodeJS.Platform
  runningVersion: string
  runningCommit: string
  lastCheckedAt: number | null
  remoteCommit: string | null
  checking: boolean
  applying: boolean
  checkFailure: string | null
  applyFailure: string | null
  staged: AeroStagedRecord | null
  build: AeroBuildRecord | null
  /** A live process holds the build lock. */
  buildActive: boolean
  buildLogPath: string | null
}

function buildFailure(facts: AeroUpdateFacts): string | null {
  const { build } = facts
  if (!build) {
    return null
  }
  if (build.state === 'building' && !facts.buildActive) {
    return 'The build stopped before it finished'
  }
  if (build.state !== 'failed') {
    return null
  }
  // A failure for an older commit must not hide a newer one.
  const stale = build.sha && facts.remoteCommit && build.sha !== facts.remoteCommit
  return stale ? null : (build.error ?? 'The build failed')
}

export function deriveAeroUpdateStatus(facts: AeroUpdateFacts): AeroUpdateStatus {
  const stagedNew = facts.staged && facts.staged.sha !== facts.runningCommit ? facts.staged : null
  const failure = facts.applyFailure ?? facts.checkFailure ?? buildFailure(facts)
  let phase: AeroUpdateStatus['phase']
  if (!facts.packaged) {
    phase = 'development'
  } else if (facts.platform !== 'win32') {
    phase = 'unsupported'
  } else if (facts.applying) {
    phase = 'applying'
  } else if (facts.checking) {
    phase = 'checking'
  } else if (facts.build?.state === 'building' && facts.buildActive) {
    phase = 'building'
  } else if (stagedNew) {
    phase = 'staged'
  } else if (failure) {
    phase = 'failed'
  } else if (facts.remoteCommit && facts.remoteCommit !== facts.runningCommit) {
    phase = 'update-available'
  } else if (facts.remoteCommit) {
    phase = 'up-to-date'
  } else {
    phase = 'idle'
  }
  return {
    phase,
    runningVersion: facts.runningVersion,
    runningCommit: facts.runningCommit,
    lastCheckedAt: facts.lastCheckedAt,
    remoteCommit: facts.remoteCommit,
    stagedCommit: stagedNew?.sha ?? null,
    stagedVersion: stagedNew?.version || null,
    buildLogPath: facts.buildLogPath,
    failure: phase === 'failed' || phase === 'staged' ? failure : null
  }
}

/** A manual check always runs; background ones respect the interval so restarts do not spam the remote. */
export function backgroundCheckDelay(
  lastCheckedAt: number | null,
  now: number,
  intervalMs: number,
  startupDelayMs: number
): number {
  if (lastCheckedAt === null) {
    return startupDelayMs
  }
  return Math.max(startupDelayMs, lastCheckedAt + intervalMs - now)
}
