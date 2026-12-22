import { join } from 'node:path'
import type { AeroKnowledgeCorpus } from '../../../cli/aero/aero-knowledge-corpus'
import { resolveAeroKnowledgeRoot } from '../../../cli/aero/aero-knowledge-root'
import {
  createAeroKnowledgeTools,
  type AeroKnowledgeTools
} from '../../../cli/aero/aero-knowledge-tools'
import { probeDirectory } from '../aero-workspace-files'
import { ensureAeroStoreWatch } from '../data-store/aero-data-store-watch'

export type AeroAuthorizePath = (path: string) => Promise<string>

type Session = { tools: AeroKnowledgeTools; corpus: Promise<AeroKnowledgeCorpus> | null }

const MAX_SESSIONS = 3
/** Least recently used first: a parsed store of thousands of notes is not kept for every project. */
const sessions = new Map<string, Session>()

function sessionOf(root: string): Session {
  const session = sessions.get(root) ?? { tools: createAeroKnowledgeTools(root), corpus: null }
  sessions.delete(root)
  sessions.set(root, session)
  for (const [oldest] of sessions) {
    if (sessions.size <= MAX_SESSIONS) {
      break
    }
    sessions.delete(oldest)
  }
  return session
}

/**
 * The store the agents of this workspace use: the nearest one at or above it, when the app may read
 * that folder; the workspace itself otherwise.
 */
export async function resolveAeroKnowledgePanelRoot(
  given: string,
  authorize: AeroAuthorizePath
): Promise<string> {
  const requested = await authorize(given)
  const nearest = await resolveAeroKnowledgeRoot(requested, true)
  return authorize(nearest).catch(() => requested)
}

/** The parsed store; `refresh` re-checks its files, anything else reuses what is already in memory. */
export async function readAeroKnowledgeCorpus(
  root: string,
  refresh = false
): Promise<AeroKnowledgeCorpus> {
  const session = sessionOf(root)
  if (refresh || session.corpus === null) {
    if (refresh) {
      await ensureAeroStoreWatch(root)
    }
    const reading = session.tools.owner.corpus()
    session.corpus = reading
    // A failed read is not kept, nor its pinned location: a repaired store works on the next try.
    reading.catch(() => {
      if (session.corpus === reading) {
        session.corpus = null
        if (sessions.get(root) === session) {
          sessions.delete(root)
        }
      }
    })
  }
  return session.corpus ?? session.tools.owner.corpus()
}

/** One locked change through the agents' own store; the next read parses again. */
export async function changeAeroKnowledge<T>(
  root: string,
  change: (tools: AeroKnowledgeTools) => Promise<T>
): Promise<T> {
  const session = sessionOf(root)
  try {
    return await change(session.tools)
  } finally {
    session.corpus = null
  }
}

/** Whether the project ran `nya init`; a `.nya` that is a link or not a folder is refused. */
export async function hasAeroScars(root: string): Promise<boolean> {
  const probed = await probeDirectory(root, join(root, '.nya', 'scars'))
  if (probed.status === 'skipped') {
    throw new Error(`.nya/scars ${probed.reason}`)
  }
  return probed.status === 'ok'
}
