import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { writeCodexHistoryFixture } from '../native-chat/agent-session-journal/history-import/codex-history-test-fixture'
import { openAgentSessionJournal } from '../native-chat/agent-session-journal/store/journal-store-factory'
import type { JournalSqlDatabase } from '../native-chat/agent-session-journal/database/journal-sql-database'
import { codexProviderHandle } from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import { openTestAgentSessionRecordStoreSlot } from '../runtime/agent-session/records/agent-session-record-store-test-harness'
import {
  closeAgentSessionRecordStoreDatabase,
  retireAgentSessionRecordStore
} from '../runtime/agent-session/records/agent-session-record-store-slot'
import { AERO_ADOPTION_RECEIPT, adoptStagedAeroConversations } from './aero-import-adoption'
import { stageAeroImport } from './aero-import-stage'

const THREAD = '01a17c81-30d1-72f0-b84e-002ddfe6fd47'
const roots: string[] = []
const journalOpens = vi.hoisted(() => ({ failures: 0 }))

vi.mock(
  '../native-chat/agent-session-journal/store/journal-store-factory',
  async (importActual) => {
    const actual = await importActual<{
      openAgentSessionJournal: typeof openAgentSessionJournal
    }>()
    return {
      openAgentSessionJournal: (options: Parameters<typeof actual.openAgentSessionJournal>[0]) => {
        if (journalOpens.failures > 0) {
          journalOpens.failures--
          return Promise.reject(new Error('journal unavailable'))
        }
        return actual.openAgentSessionJournal(options)
      }
    }
  }
)

afterEach(async () => {
  await retireAgentSessionRecordStore((opened) =>
    closeAgentSessionRecordStoreDatabase(opened?.journalDatabase)
  )
  journalOpens.failures = 0
  vi.unstubAllEnvs()
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

/** A staged profile holding one Codex chat of a git project; the project is returned too. */
async function stageCodexChat() {
  const root = await mkdtemp(join(tmpdir(), 'aero-adopt-'))
  roots.push(root)
  const [source, parent, project, codexHome, claudeHome] = [
    'source',
    'rehearsals',
    'project',
    'codex',
    'claude'
  ].map((name) => join(root, name))
  await Promise.all(
    [join(source, 'sessions'), parent, project, join(codexHome, 'sessions'), claudeHome].map(
      (path) => mkdir(path, { recursive: true })
    )
  )
  execFileSync('git', ['init', '-q', project])
  vi.stubEnv('CODEX_HOME', codexHome)
  vi.stubEnv('CLAUDE_CONFIG_DIR', claudeHome)
  await writeCodexHistoryFixture(join(codexHome, 'sessions'), THREAD, ['hello'])
  await writeFile(join(source, 'workspaces.json'), JSON.stringify([{ id: 'w1', root: project }]))
  await writeFile(
    join(source, 'sessions', 'ui-1.json'),
    JSON.stringify({
      id: 'ui-1',
      workspace: 'w1',
      model: 'gpt-5.5',
      claudeSessionId: THREAD,
      claudeFresh: false,
      title: 'Port the board'
    })
  )
  const { destination } = await stageAeroImport(source, parent)
  return { destination, project }
}

async function readReceipt(destination: string) {
  return JSON.parse(await readFile(join(destination, AERO_ADOPTION_RECEIPT), 'utf8'))
}

async function countMessages(
  journalDatabase: JournalSqlDatabase,
  sessionId: string,
  workspaceId: string
) {
  const journal = await openAgentSessionJournal({
    database: journalDatabase,
    identity: {
      sessionId,
      workspaceId,
      hostId: 'local',
      agent: 'codex',
      providerHandle: codexProviderHandle(THREAD)
    }
  })
  try {
    let messages = 0
    await journal.reads.visitItems({ kinds: ['message'] }, () => {
      messages++
    })
    return messages
  } finally {
    await journal.close()
  }
}

it('adopts a staged chat once as a released native record with its history', async () => {
  const { destination, project } = await stageCodexChat()
  const logger = { warn: vi.fn(), error: vi.fn() }

  const { store, journalDatabase } = await openTestAgentSessionRecordStoreSlot({
    stateDirectory: destination,
    hostId: 'local',
    logger,
    legacySessionTabIds: [],
    teammateHomeBots: () => []
  })

  expect(logger.error).not.toHaveBeenCalled()
  const receiptText = await readFile(join(destination, AERO_ADOPTION_RECEIPT), 'utf8')
  const receipt = JSON.parse(receiptText)
  expect(receipt).toMatchObject({ status: 'complete', adopted: 1, providerResumed: false })
  const [result] = receipt.results
  expect(result).toMatchObject({ provider: 'codex', providerSessionId: THREAD, status: 'adopted' })
  const catalog = JSON.parse(await readFile(join(destination, 'orca-data.json'), 'utf8'))
  // Worktree rows key on git's own spelling of the checkout (`C:/...` on Windows).
  const checkout = execFileSync('git', ['-C', project, 'worktree', 'list', '--porcelain'], {
    encoding: 'utf8'
  })
    .split(/\r?\n/)[0]
    .slice('worktree '.length)
  expect(catalog.repos[0]).toMatchObject({ kind: 'git', path: checkout })
  const workspaceId = `${catalog.repos[0].id}::${checkout}`
  expect(store.getRecord(result.sessionId)).toMatchObject({
    provider: 'codex',
    conversationName: 'Port the board',
    location: { workspaceId, workspaceKind: 'git-worktree' },
    lease: { ownerProcess: null }
  })
  const messages = await countMessages(journalDatabase, result.sessionId, workspaceId)
  expect(messages).toBe(result.items)
  expect(messages).toBeGreaterThan(0)

  // The receipt makes later opens a no-op.
  await adoptStagedAeroConversations({
    stateDirectory: destination,
    store,
    journalDatabase,
    logger
  })
  expect(await readFile(join(destination, AERO_ADOPTION_RECEIPT), 'utf8')).toBe(receiptText)
})

it('retries a failed adoption on the next open and refills the committed record', async () => {
  const { destination } = await stageCodexChat()
  const logger = { warn: vi.fn(), error: vi.fn() }
  journalOpens.failures = 1

  const { store, journalDatabase } = await openTestAgentSessionRecordStoreSlot({
    stateDirectory: destination,
    hostId: 'local',
    logger,
    legacySessionTabIds: [],
    teammateHomeBots: () => []
  })

  expect(logger.error).toHaveBeenCalledTimes(1)
  const failed = await readReceipt(destination)
  expect(failed).toMatchObject({ status: 'incomplete', attempts: 1, adopted: 0 })
  const [refused] = failed.results
  expect(refused).toMatchObject({ status: 'failed', reason: 'journal unavailable' })

  await adoptStagedAeroConversations({
    stateDirectory: destination,
    store,
    journalDatabase,
    logger
  })

  const retried = await readReceipt(destination)
  expect(retried).toMatchObject({ status: 'complete', attempts: 2, adopted: 1 })
  const [result] = retried.results
  // Deterministic ids: the record the failed attempt committed is the one refilled now.
  expect(result).toMatchObject({ status: 'adopted' })
  const record = store.getRecord(result.sessionId)
  expect(record).not.toBeNull()
  expect(await countMessages(journalDatabase, result.sessionId, record!.location.workspaceId)).toBe(
    result.items
  )
})

it('opens the store and skips adoption when the receipt is unreadable', async () => {
  const { destination } = await stageCodexChat()
  await writeFile(join(destination, AERO_ADOPTION_RECEIPT), '{"status":')
  const logger = { warn: vi.fn(), error: vi.fn() }

  const { store } = await openTestAgentSessionRecordStoreSlot({
    stateDirectory: destination,
    hostId: 'local',
    logger,
    legacySessionTabIds: [],
    teammateHomeBots: () => []
  })

  expect(store.readOnly).toBe(false)
  expect(await readFile(join(destination, AERO_ADOPTION_RECEIPT), 'utf8')).toBe('{"status":')
})

it('stops retrying after three failed attempts', async () => {
  const { destination } = await stageCodexChat()
  const logger = { warn: vi.fn(), error: vi.fn() }
  journalOpens.failures = 10
  const { store, journalDatabase } = await openTestAgentSessionRecordStoreSlot({
    stateDirectory: destination,
    hostId: 'local',
    logger,
    legacySessionTabIds: [],
    teammateHomeBots: () => []
  })
  for (let run = 0; run < 3; run++) {
    await adoptStagedAeroConversations({
      stateDirectory: destination,
      store,
      journalDatabase,
      logger
    })
  }

  expect(await readReceipt(destination)).toMatchObject({ status: 'incomplete', attempts: 3 })
  expect(journalOpens.failures).toBe(7)
})
