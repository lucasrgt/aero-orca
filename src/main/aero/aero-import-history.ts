import { homedir } from 'node:os'
import { join, isAbsolute, relative } from 'node:path'
import { realpath } from 'node:fs/promises'
import { z } from 'zod'
import { prepareLegacyTranscriptImport } from '../native-chat/agent-session-journal/history-import/journal-legacy-import'
import { indexAeroProviderTranscripts } from './aero-provider-transcript-index'
import { listFiles, readGuardedFile } from './aero-workspace-files'
import { inspectAeroSession } from '../../shared/aero/aero-session-continuity'
import type { AeroIssue } from '../../shared/aero/aero-workspace-snapshot'

const workspacesSchema = z.array(z.object({ id: z.string(), root: z.string() }))
const identitySchema = z.object({ claudeSessionId: z.string(), claudeFresh: z.literal(false) })
type Index = Awaited<ReturnType<typeof indexAeroProviderTranscripts>>

function accountRoot(name: string, fallback: string): string {
  const override = process.env[name]
  return override && isAbsolute(override) ? override : join(homedir(), fallback)
}

async function validateSession(
  raw: unknown,
  workspaces: Map<string, string>,
  indexes: { claude: Index; codex: Index[]; codexRoots: string[] }
) {
  const session = inspectAeroSession(raw, new Set(workspaces.keys()))
  const identity = identitySchema.safeParse(raw)
  if (
    !session.valid ||
    session.continuity !== 'candidate' ||
    !identity.success ||
    (session.provider !== 'claude' && session.provider !== 'codex')
  ) {
    return { status: 'unmapped', nativeItems: 0 }
  }
  const id = identity.data.claudeSessionId
  const paths =
    session.provider === 'claude'
      ? (indexes.claude.found.get(id) ?? [])
      : indexes.codex.flatMap((index) => index.found.get(id) ?? [])
  for (const filePath of paths) {
    const prepared = await prepareLegacyTranscriptImport({
      agent: session.provider,
      sessionId: id,
      options: {
        filePath,
        source: { providerSessionId: id, workspaceCwd: workspaces.get(session.workspace) ?? '' },
        codexSessionsDirs: indexes.codexRoots
      }
    })
    if (prepared.ok && prepared.items.length) {
      return { status: 'native-transcript-validated', nativeItems: prepared.items.length }
    }
  }
  return {
    status: paths.length
      ? 'native-transcript-refused'
      : 'provider-transcript-not-found-in-searched-homes',
    nativeItems: 0
  }
}

export async function validateAeroImportHistory(directory: string) {
  const root = await realpath(directory)
  const marker = await readGuardedFile(root, join(root, 'aero-migration-receipt.json'))
  if (
    marker.status !== 'read' ||
    !z
      .object({ schema: z.literal(1), status: z.literal('staged') })
      .safeParse(JSON.parse(marker.text)).success
  ) {
    throw new Error('Select a successfully staged rehearsal directory')
  }
  const source = join(root, 'source-profile')
  const registry = await readGuardedFile(root, join(source, 'workspaces.json'))
  if (registry.status !== 'read') {
    throw new Error('Staged workspace registry is unavailable')
  }
  const workspaces = new Map(
    workspacesSchema
      .parse(JSON.parse(registry.text))
      .map((workspace) => [workspace.id, workspace.root])
  )
  const claude = await indexAeroProviderTranscripts(
    join(accountRoot('CLAUDE_CONFIG_DIR', '.claude'), 'projects')
  )
  const codexHome = accountRoot('CODEX_HOME', '.codex')
  const codexRoots = [join(codexHome, 'sessions'), join(codexHome, 'archived_sessions')]
  const codex = await Promise.all(codexRoots.map(indexAeroProviderTranscripts))
  const issues: AeroIssue[] = []
  const results: { file: string; status: string; nativeItems: number; providerResumed: false }[] =
    []
  for (const folder of ['sessions', 'sessions-archive', 'session-backups']) {
    for (const file of await listFiles(root, join(source, folder), '.json', true, issues)) {
      try {
        const read = await readGuardedFile(root, file)
        if (read.status !== 'read') {
          throw new Error('Unreadable staged session')
        }
        results.push({
          file: relative(root, file),
          ...(await validateSession(JSON.parse(read.text), workspaces, {
            claude,
            codex,
            codexRoots
          })),
          providerResumed: false
        })
      } catch {
        results.push({
          file: relative(root, file),
          status: 'invalid-or-unreadable',
          nativeItems: 0,
          providerResumed: false
        })
      }
    }
  }
  return {
    schema: 1,
    writes: 0,
    readyForCutover: false,
    discovery: {
      claudeHomeAvailable: claude.available,
      codexHomesAvailable: codex.filter((index) => index.available).length,
      otherAccountHomesSearched: false
    },
    results,
    issues,
    limitations: [
      'Transcript validation is not provider resume or native session import',
      'Only uncompressed JSONL in environment/default account homes was searched; additional accounts and compressed transcripts require a separate check'
    ]
  }
}
