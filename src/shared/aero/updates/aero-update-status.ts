export type AeroUpdatePhase =
  | 'development'
  | 'unsupported'
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'update-available'
  | 'building'
  | 'staged'
  | 'applying'
  | 'failed'

export type AeroUpdateStatus = {
  phase: AeroUpdatePhase
  runningVersion: string
  /** Full 40-character commit the running build was made from; empty when unknown. */
  runningCommit: string
  lastCheckedAt: number | null
  remoteCommit: string | null
  stagedCommit: string | null
  stagedVersion: string | null
  buildLogPath: string | null
  /** Why the last check, build or apply failed. */
  failure: string | null
}

export type AeroUpdatesApi = {
  get: () => Promise<AeroUpdateStatus>
  check: () => Promise<AeroUpdateStatus>
  build: () => Promise<AeroUpdateStatus>
  apply: () => Promise<AeroUpdateStatus>
}
