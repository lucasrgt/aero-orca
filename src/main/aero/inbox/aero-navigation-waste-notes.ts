import type { AgentSessionRecord } from '../../../shared/agent-session/lifecycle/agent-session-record'
import { isNativeLocalLocation } from '../../../shared/execution-host/execution-host'
import { translateMain } from '../../i18n/main-i18n'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { observePRWatchCommittedRows } from '../../runtime/agent-session/lifecycle/pr-watch-runtime'
import { hasAeroAgentData } from '../aero-agent-repo'
import { depositAeroInbox } from './aero-inbox-store'
import {
  aeroWorstNavigationWaste,
  createAeroNavigationObserver,
  type AeroTurnFiles
} from './aero-navigation-waste'

type Records = { getRecord: (sessionId: string) => AgentSessionRecord | null | undefined }
type Workspaces = { resolveWorkspacePath: (workspaceId: string) => Promise<string> }
type CommittedRows = NonNullable<StructuredAgentSessionHost['deps']['observeCommittedRows']>

async function report(
  records: Records,
  workspaces: Workspaces,
  sessionId: string,
  files: AeroTurnFiles
): Promise<void> {
  const location = records.getRecord(sessionId)?.location
  if (!location || !isNativeLocalLocation(location)) {
    return
  }
  const root = await workspaces.resolveWorkspacePath(location.workspaceId)
  const waste = aeroWorstNavigationWaste(root, files)
  if (!waste || !(await hasAeroAgentData(root))) {
    return
  }
  await depositAeroInbox(root, {
    source: 'Aero Orca',
    kind: 'navigation-waste',
    priority: 'low',
    coalesceKey: `navwaste:${waste.area}`,
    summary: translateMain(
      'aero.inbox.wasteSummary',
      '{{opened}} files opened and {{worked}} changed in {{area}} in one turn',
      waste
    ),
    body: translateMain(
      'aero.inbox.wasteBody',
      'The agent searched this area far more than it changed it. A short CONTEXT.md there, saying what each file is for, saves that search next time.'
    )
  })
}

/** Fork: after upstream's own observer, leaves one low-priority note when a turn opened far more of an area than it changed. */
export function observeAeroCommittedRows(records: Records, workspaces: Workspaces): CommittedRows {
  // Never the chat's problem: a note that cannot be left is only logged.
  const observeNavigation = createAeroNavigationObserver((sessionId, files) => {
    void report(records, workspaces, sessionId, files).catch((error: unknown) =>
      console.warn('[aero] a navigation note could not be left', error)
    )
  })
  return (sessionId, journal, rows) => {
    observePRWatchCommittedRows(sessionId, journal, rows)
    observeNavigation(sessionId, rows)
  }
}
