import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { writeCodexHistoryFixture } from '../native-chat/agent-session-journal/history-import/codex-history-test-fixture'
import { openAgentSessionJournal } from '../native-chat/agent-session-journal/journal-store-factory'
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

afterEach(async () => {
  await retireAgentSessionRecordStore((opened) =>
    closeAgentSessionRecordStoreDatabase(opened?.journalDatabase)
  )
  vi.unstubAllEnvs()
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

it('adopts a staged chat once as a released native record with its history', async () => {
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
  const logger = { warn: vi.fn(), error: vi.fn() }

  const { store, journalDatabase } = await openTestAgentSessionRecordStoreSlot({
    stateDirectory: destination,
    hostId: 'local',
    logger,
    legacySessionTabIds: []
  })

  expect(logger.error).not.toHaveBeenCalled()
  const receiptText = await readFile(join(destination, AERO_ADOPTION_RECEIPT), 'utf8')
  const receipt = JSON.parse(receiptText)
  expect(receipt).toMatchObject({ adopted: 1, providerResumed: false })
  const [result] = receipt.results
  expect(result).toMatchObject({ provider: 'codex', providerSessionId: THREAD, status: 'adopted' })
  const catalog = JSON.parse(await readFile(join(destination, 'orca-data.json'), 'utf8'))
  const workspaceId = `${catalog.repos[0].id}::${await realpath(project)}`
  const record = store.getRecord(result.sessionId)
  expect(record).toMatchObject({
    provider: 'codex',
    conversationName: 'Port the board',
    location: { workspaceId, workspaceKind: 'git-worktree' },
    lease: { ownerProcess: null }
  })
  const journal = await openAgentSessionJournal({
    database: journalDatabase,
    identity: {
      sessionId: result.sessionId,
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
    expect(messages).toBe(result.items)
    expect(messages).toBeGreaterThan(0)
  } finally {
    await journal.close()
  }

  // The receipt makes later opens a no-op.
  await adoptStagedAeroConversations({
    stateDirectory: destination,
    store,
    journalDatabase,
    logger
  })
  expect(await readFile(join(destination, AERO_ADOPTION_RECEIPT), 'utf8')).toBe(receiptText)
})
