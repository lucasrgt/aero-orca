import { app } from 'electron'
import { resolveAeroKanbanRoot } from '../../cli/aero/aero-kanban-root'
import { getRepoExecutionHostId } from '../../shared/execution-host/execution-host'
import {
  aeroAutonomyRuntime,
  currentAeroAutonomyControl
} from '../aero/autonomy/aero-autonomy-runtime'
import { aeroAutonomyRepoKey } from '../aero/autonomy/aero-autonomy-store'
import {
  awaitAeroClaudeSource,
  bindAeroUnattendedClaude
} from '../aero/autonomy/aero-unattended-claude'
import {
  readAeroKnowledgeCorpus,
  resolveAeroKnowledgePanelRoot
} from '../aero/knowledge/aero-knowledge-sessions'
import type { AeroPhoneQuestion } from '../aero/phone/aero-phone-ask'
import {
  aeroPhoneAskPrompt,
  aeroPhoneCardsOf,
  aeroPhoneNotesFor,
  answerAeroPhoneQuestion
} from '../aero/phone/aero-phone-ask-model'
import type { Store } from '../persistence/loading-store/store'
import { quitTeardownStartGate } from '../startup/quit/quit-teardown-start-gate'
import { isNativeUpdateInstallUnderWay } from '../updater/updater-service-slot'

/** True as well when the controls cannot be read. */
export const isAeroStopped = (): Promise<boolean> =>
  currentAeroAutonomyControl().then(
    (control) => control.stop.engaged,
    () => true
  )

/** Reads a local project's notes and boards, and asks the Claude account whose usage Orca reads. */
export async function answerFromAeroProject(
  { place, question, signal }: AeroPhoneQuestion,
  store: Store,
  authorize: (path: string) => Promise<string>
): Promise<string> {
  const repo = store.getRepos().find(({ id }) => id === place.id)
  if (!repo || getRepoExecutionHostId(repo) !== 'local') {
    throw new Error('Aero reads the notes and boards only of projects on this computer')
  }
  const root = await authorize(repo.path).then(resolveAeroKanbanRoot).then(authorize)
  const [notes, cards, account] = await Promise.all([
    resolveAeroKnowledgePanelRoot(repo.path, authorize)
      .then((found) => readAeroKnowledgeCorpus(found, true))
      .then(({ index }) => aeroPhoneNotesFor(index, question, new Date()))
      .catch(() => ''),
    aeroPhoneCardsOf(root).catch(() => ''),
    awaitAeroClaudeSource(aeroAutonomyRuntime().rateLimits, signal).then(() =>
      bindAeroUnattendedClaude(process.env)
    )
  ])
  const { reading } = account.usage(Date.now())
  if (reading.known && reading.sessionExhausted) {
    throw new Error('The Claude session quota is exhausted')
  }
  return answerAeroPhoneQuestion({
    dataDirectory: app.getPath('userData'),
    key: aeroAutonomyRepoKey(root),
    prompt: aeroPhoneAskPrompt({ project: repo.displayName, question, notes, cards }),
    env: account.env,
    signal,
    assertAllowed: async () => {
      if (quitTeardownStartGate.hasStarted() || isNativeUpdateInstallUnderWay()) {
        throw new Error('Aero Orca is closing')
      }
      if (await isAeroStopped()) {
        throw new Error('Aero is stopped')
      }
    }
  })
}
