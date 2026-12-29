import { isAbsolute, posix, relative, resolve } from 'node:path'
import { isRootAgentJournalItem } from '../../../shared/agent-session/journal/agent-session-journal-producer'
import type { AgentJournalItemBody } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { readAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import type { JournalWriterCommit } from '../../native-chat/agent-session-journal/writing/journal-writer-changes'

const WORK_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
/** Fewer distinct files than this opened in one area is ordinary work. */
const MIN_OPENED = 5
const OPENED_PER_WORKED = 3
const MAX_FILES = 2000
const MAX_CHATS = 100

export type AeroTurnFiles = { opened: Set<string>; worked: Set<string> }
export type AeroAreaWaste = { area: string; opened: number; worked: number }

function toolFile(input: unknown): string | null {
  if (typeof input !== 'object' || input === null) {
    return null
  }
  const path =
    'file_path' in input ? input.file_path : 'notebook_path' in input ? input.notebook_path : null
  return typeof path === 'string' ? path : null
}

function note(files: Set<string>, path: string | null): void {
  if (path && files.size < MAX_FILES) {
    files.add(path)
  }
}

function noteFiles(turn: AeroTurnFiles, body: AgentJournalItemBody): void {
  if (body.kind === 'diff') {
    for (const path of body.paths ?? [body.path]) {
      note(turn.worked, path)
    }
  } else if (body.kind === 'tool-call') {
    if (body.name === 'Read') {
      note(turn.opened, toolFile(body.input))
    } else if (WORK_TOOLS.has(body.name)) {
      note(turn.worked, toolFile(body.input))
    }
  }
}

/**
 * Collects what each chat's own agent opened and changed during one turn, in memory only; `onTurn`
 * hears of a turn that ended with enough opened files to judge. Rows outside a turn seen starting
 * here (imported history) are ignored.
 */
export function createAeroNavigationObserver(
  onTurn: (sessionId: string, files: AeroTurnFiles) => void
): (sessionId: string, rows: JournalWriterCommit | undefined) => void {
  const turns = new Map<string, AeroTurnFiles & { turnId: string }>()
  return (sessionId, rows) => {
    for (const item of rows?.publication?.items ?? []) {
      if (!isRootAgentJournalItem(item)) {
        continue
      }
      const current = turns.get(sessionId)
      const turn = readAgentJournalTurn(item.body)
      if (!turn) {
        if (current) {
          noteFiles(current, item.body)
        }
      } else if (turn.state === 'running') {
        if (current?.turnId !== turn.turnId) {
          turns.delete(sessionId)
          turns.set(sessionId, { turnId: turn.turnId, opened: new Set(), worked: new Set() })
          const oldest = turns.keys().next().value
          if (turns.size > MAX_CHATS && oldest !== undefined) {
            turns.delete(oldest)
          }
        }
      } else if (current?.turnId === turn.turnId) {
        turns.delete(sessionId)
        if (current.opened.size >= MIN_OPENED) {
          onTurn(sessionId, current)
        }
      }
    }
  }
}

/** navwaste.rs's measure: the folder of `root` most opened while hardly changed, or null. */
export function aeroWorstNavigationWaste(root: string, files: AeroTurnFiles): AeroAreaWaste | null {
  const areas = new Map<string, { opened: Set<string>; worked: Set<string> }>()
  for (const kind of ['opened', 'worked'] as const) {
    for (const file of files[kind]) {
      const inside = relative(root, resolve(root, file)).replaceAll('\\', '/')
      const area = posix.dirname(inside)
      // Files of other places, and of the root itself, have no area here that a map could serve.
      if (isAbsolute(inside) || inside.startsWith('../') || area === '.') {
        continue
      }
      const entry = areas.get(area) ?? { opened: new Set(), worked: new Set() }
      entry[kind].add(inside)
      areas.set(area, entry)
    }
  }
  return [...areas]
    .map(([area, entry]) => ({ area, opened: entry.opened.size, worked: entry.worked.size }))
    .filter(({ opened, worked }) => opened >= MIN_OPENED && worked * OPENED_PER_WORKED <= opened)
    .reduce<AeroAreaWaste | null>(
      (worst, entry) => (worst && worst.opened >= entry.opened ? worst : entry),
      null
    )
}
