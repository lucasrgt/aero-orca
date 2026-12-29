import { createHash } from 'node:crypto'
import { access, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { JournalSqlDatabase } from '../native-chat/agent-session-journal/database/journal-sql-database'
import { prepareLegacyTranscriptImport } from '../native-chat/agent-session-journal/history-import/journal-legacy-import'
import { openAgentSessionJournal } from '../native-chat/agent-session-journal/store/journal-store-factory'
import type { StructuredAgentSessionLogger } from '../native-chat/agent-session-wire/host/structured-agent-session-logger'
import type { AgentSessionRecordStore } from '../runtime/agent-session/records/agent-session-record-store'
import {
  claudeProviderHandle,
  codexProviderHandle
} from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { composeWorktreeId } from '../../shared/worktree/id'
import { collectAeroImportHistory, type AeroImportConversation } from './aero-import-history'

export const AERO_MIGRATION_RECEIPT = 'aero-migration-receipt.json'
export const AERO_ADOPTION_RECEIPT = 'aero-adoption-receipt.json'

const stagedSchema = z.object({
  schema: z.literal(1),
  status: z.literal('staged'),
  createdAt: z.string(),
  projects: z.array(
    z.object({
      id: z.string(),
      sourceId: z.string(),
      repoId: z.string().optional(),
      folder: z.string().optional()
    })
  )
})
const adoptionSchema = z.object({
  status: z.enum(['complete', 'incomplete']),
  attempts: z.number()
})
/** A deterministic failure must not rescan every provider home on every launch forever. */
const MAX_ADOPTION_ATTEMPTS = 3
const catalogSchema = z.object({ repos: z.array(z.object({ id: z.string(), path: z.string() })) })

type AdoptionOutcome = {
  provider: string
  providerSessionId: string
  sessionId?: string
  status: 'adopted' | 'already-adopted' | 'project-unavailable' | 'transcript-refused' | 'failed'
  items?: number
  reason?: string
}

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false
  )

/** Deterministic UUID, so a run interrupted before its receipt replays the same records. */
function uuidFrom(digest: string): string {
  const hex = `${digest.slice(0, 12)}4${digest.slice(13, 16)}${((Number.parseInt(digest[16], 16) & 3) | 8).toString(16)}${digest.slice(17, 32)}`
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

async function adoptOne(
  conversation: AeroImportConversation,
  target: { repoId: string; path: string; folder: string },
  deps: { store: AgentSessionRecordStore; journalDatabase: JournalSqlDatabase; stagedAt: number }
): Promise<AdoptionOutcome> {
  const { provider, providerSessionId } = conversation
  const digest = createHash('sha256')
    .update(`aero-import:${provider}:${providerSessionId}`)
    .digest('hex')
  const sessionId = uuidFrom(digest)
  const base = { provider, providerSessionId, sessionId }
  const prepared = await prepareLegacyTranscriptImport({
    agent: provider,
    sessionId: providerSessionId,
    options: {
      filePath: conversation.transcriptPath,
      // The folder the conversation ran in; it may be inside the project.
      source: { providerSessionId, workspaceCwd: target.folder },
      codexSessionsDirs: conversation.codexSessionsDirs
    }
  })
  if (!prepared.ok || prepared.items.length === 0) {
    return {
      ...base,
      status: 'transcript-refused',
      reason: prepared.ok ? 'Transcript is empty' : prepared.error
    }
  }
  const workspaceId = composeWorktreeId(target.repoId, target.path)
  const providerHandle =
    provider === 'claude'
      ? claudeProviderHandle(providerSessionId, null)
      : codexProviderHandle(providerSessionId)
  let record = deps.store.getRecord(sessionId)
  if (!record) {
    const now = Date.now()
    // A released record: no owner, lease or process; the first open resumes the provider.
    record = (
      await deps.store.founding.commit({
        sessionId,
        location: {
          executionHostId: LOCAL_EXECUTION_HOST_ID,
          wslDistro: null,
          workspaceId,
          // A project's own checkout (`repo::path`), never a `folder:` workspace.
          workspaceKind: 'git-worktree'
        },
        provider,
        accountHome: conversation.accountHome,
        launchDirectory: target.folder,
        ...(conversation.title ? { conversationName: conversation.title } : {}),
        expectedFence: null,
        spawnToken: '',
        claimKeyId: uuidFrom(createHash('sha256').update(`claim:${digest}`).digest('hex')),
        handoffOperationId: null,
        probe: { outcome: 'indeterminate', reason: 'Offline import acquires no runtime' },
        operation: {
          callerKey: 'aero-import',
          operationId: `${deps.stagedAt}-${digest.slice(0, 32)}`,
          fingerprint: digest
        },
        now,
        adoptedHandleLink: {
          linkId: uuidFrom(createHash('sha256').update(`link:${digest}`).digest('hex')),
          handle: providerHandle,
          origin: 'adopted',
          mintedAtFence: 1,
          observedAt: now
        }
      })
    ).record
  }
  if (record.lease.ownerProcess !== null) {
    throw new Error('Import must not acquire a runtime')
  }
  const journal = await openAgentSessionJournal({
    database: deps.journalDatabase,
    identity: { sessionId, workspaceId, hostId: deps.store.hostId, agent: provider, providerHandle }
  })
  try {
    // Never replace history a resumed or partially imported chat already wrote.
    if (journal.cursor().sequence > 1) {
      return { ...base, status: 'already-adopted' }
    }
    await journal.write({
      kind: 'epoch-replace',
      reason: 'legacy_import',
      fence: record.lease.runtimeFence,
      items: prepared.items
    })
  } finally {
    await journal.close()
  }
  return { ...base, status: 'adopted', items: prepared.items.length }
}

/**
 * Adopt a staged Aero profile's validated chats as released native records, once. Runs only when
 * the open profile is itself an `orca aero import stage` rehearsal (its receipt sits at the root),
 * before any reader sees the store, so no live conversation can race the writes.
 */
export async function adoptStagedAeroConversations(args: {
  stateDirectory: string
  store: AgentSessionRecordStore
  journalDatabase: JournalSqlDatabase
  logger: StructuredAgentSessionLogger
}): Promise<void> {
  const { stateDirectory, store, journalDatabase, logger } = args
  const receiptPath = join(stateDirectory, AERO_MIGRATION_RECEIPT)
  const adoptionPath = join(stateDirectory, AERO_ADOPTION_RECEIPT)
  if (!(await exists(receiptPath))) {
    return
  }
  // Never throws: store open must not depend on this file. Unreadable or malformed means done.
  const previous = (await exists(adoptionPath))
    ? await readFile(adoptionPath, 'utf8')
        .then(
          (text) => adoptionSchema.safeParse(JSON.parse(text)),
          () => ({ success: false as const })
        )
        .catch(() => ({ success: false as const }))
    : null
  if (
    previous &&
    (!previous.success ||
      previous.data.status === 'complete' ||
      previous.data.attempts >= MAX_ADOPTION_ATTEMPTS)
  ) {
    return
  }
  if (store.readOnly) {
    logger.warn('Aero import skipped: the chat store is read-only', { scope: 'aero-import' })
    return
  }
  const attempts = (previous?.success ? previous.data.attempts : 0) + 1
  const record = async (body: Record<string, unknown>) => {
    const complete = body.status === 'complete'
    if (!complete) {
      // A committed record whose journal stayed empty is refilled by the next attempt.
      logger.error(
        attempts < MAX_ADOPTION_ATTEMPTS
          ? 'Aero import adoption incomplete; it retries on the next open'
          : 'Aero import adoption incomplete; giving up after repeated attempts',
        { scope: 'aero-import', attempts, error: body.error }
      )
    }
    // Written aside then renamed: a crash mid-write never leaves a half receipt.
    const pending = `${adoptionPath}.${process.pid}.tmp`
    await writeFile(
      pending,
      JSON.stringify(
        { schema: 1, attempts, recordedAt: new Date().toISOString(), ...body },
        null,
        2
      ),
      { mode: 0o600 }
    )
    await rename(pending, adoptionPath)
  }
  try {
    const staged = stagedSchema.safeParse(JSON.parse(await readFile(receiptPath, 'utf8')))
    if (!staged.success) {
      return
    }
    const catalog = catalogSchema.parse(
      JSON.parse(await readFile(join(stateDirectory, 'orca-data.json'), 'utf8'))
    )
    const { report, conversations } = await collectAeroImportHistory(stateDirectory)
    const stagedAt = Date.parse(staged.data.createdAt)
    const results: AdoptionOutcome[] = []
    const seen = new Set<string>()
    for (const conversation of conversations) {
      const key = `${conversation.provider}:${conversation.providerSessionId}`
      if (seen.has(key)) {
        continue
      }
      seen.add(key)
      const project = staged.data.projects.find(
        (entry) => entry.sourceId === conversation.workspaceSourceId
      )
      const repo = catalog.repos.find((entry) => entry.id === (project?.repoId ?? project?.id))
      if (!repo) {
        results.push({
          provider: conversation.provider,
          providerSessionId: conversation.providerSessionId,
          status: 'project-unavailable'
        })
        continue
      }
      try {
        results.push(
          await adoptOne(
            conversation,
            { repoId: repo.id, path: repo.path, folder: project?.folder ?? repo.path },
            { store, journalDatabase, stagedAt }
          )
        )
      } catch (error) {
        results.push({
          provider: conversation.provider,
          providerSessionId: conversation.providerSessionId,
          status: 'failed',
          reason: error instanceof Error ? error.message : String(error)
        })
      }
    }
    const failed = results.filter((result) => result.status === 'failed')
    await record({
      status: failed.length ? 'incomplete' : 'complete',
      ...(failed.length ? { error: failed[0].reason } : {}),
      // Chats adopted by an earlier attempt report `already-adopted` and still count.
      adopted: results.filter(
        (result) => result.status === 'adopted' || result.status === 'already-adopted'
      ).length,
      providerResumed: false,
      results: results.map(({ provider, providerSessionId, sessionId, status, items, reason }) => ({
        provider,
        providerSessionId,
        sessionId,
        status,
        items,
        reason
      })),
      history: report
    })
  } catch (error) {
    await record({
      status: 'incomplete',
      error: error instanceof Error ? error.message : String(error)
    }).catch((writeError: unknown) =>
      logger.error('Aero import adoption failed', { scope: 'aero-import', error: writeError })
    )
  }
}
