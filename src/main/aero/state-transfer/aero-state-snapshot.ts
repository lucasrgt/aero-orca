import { aeroAutonomyRepoKey, readAeroAutonomyControl } from '../autonomy/aero-autonomy-store'
import { aeroAutonomyTransferOf } from '../autonomy/aero-owner-mutation'
import { readAeroDataStoreEntries } from '../data-store/aero-data-store-file'
import type { AeroAgentModes } from '../../../shared/aero/aero-agent-modes'
import type { AeroScheduledMessage } from '../../../shared/aero/aero-later-command'
import { redactAeroSecrets } from '../../../shared/aero/aero-crash-redaction'
import {
  AERO_STATE_FORMAT,
  AERO_STATE_VERSION,
  type AeroStateAdded,
  type AeroStateFile,
  type AeroStateSections,
  type AeroWindowSettings
} from '../../../shared/aero/state-transfer/aero-state-file'

/** The stores behind the exported state; the app wires its own and a test wires a temporary profile. */
export type AeroStateHost = {
  dataDirectory: string
  readQuickCapture: () => boolean
  setQuickCapture: (enabled: boolean) => Promise<unknown>
  readLoopRotation: () => Promise<boolean>
  setLoopRotation: (enabled: boolean) => Promise<unknown>
  readAgentModes: () => AeroAgentModes
  writeAgentModes: (modes: AeroAgentModes) => Promise<unknown>
  readScheduled: () => AeroScheduledMessage[]
  addScheduled: (message: AeroScheduledMessage) => boolean
  removeScheduled: (id: string) => void
}

const holdsSecret = (text: string): boolean => redactAeroSecrets(text) !== text

/** This profile's state. Messages that look like they carry a credential stay out and are counted. */
export async function snapshotAeroState(
  host: AeroStateHost,
  window: AeroWindowSettings
): Promise<{ sections: AeroStateSections; leftOut: number }> {
  const scheduled = host.readScheduled()
  const clean = scheduled.filter((message) => !holdsSecret(message.text))
  return {
    sections: {
      window,
      quickCapture: host.readQuickCapture(),
      loopRotation: await host.readLoopRotation(),
      agentModes: host.readAgentModes(),
      autonomy: aeroAutonomyTransferOf(await readAeroAutonomyControl(host.dataDirectory)),
      dataStores: await readAeroDataStoreEntries(host.dataDirectory),
      scheduled: clean.map(({ id, sessionId, worktreeId, text, runAt, createdAt }) => ({
        id,
        sessionId,
        worktreeId,
        text,
        runAt,
        createdAt
      }))
    },
    leftOut: scheduled.length - clean.length
  }
}

export function renderAeroState(sections: AeroStateSections, added?: AeroStateAdded): string {
  const file: AeroStateFile = {
    format: AERO_STATE_FORMAT,
    version: AERO_STATE_VERSION,
    exportedAt: new Date().toISOString(),
    sections,
    ...(added ? { added } : {})
  }
  return `${JSON.stringify(file, null, 2)}\n`
}

export const aeroStateProjectKey = aeroAutonomyRepoKey
