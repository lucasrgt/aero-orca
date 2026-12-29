import { errorMessage } from '#shared/errors/error-message'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Server,
  StdioServerTransport
} from '../../main/aero/aero-knowledge-mcp-sdk'
import { AERO_KANBAN_BOARD_TOOLS } from './aero-kanban-board-tool-schemas'
import { AERO_KANBAN_CARD_TOOLS } from './aero-kanban-card-tool-schemas'
import { AERO_KANBAN_CARD_WORK_TOOLS } from './aero-kanban-card-work-tool-schemas'
import {
  pinAeroDataLocation,
  type AeroDataRoot
} from '../../main/aero/data-store/aero-data-location'
import { getDefaultUserDataPath } from '../runtime/profile/metadata'
import { askAeroAppCredit } from './aero-app-credit'
import { AERO_INBOX_TOOLS, createAeroInboxTools } from './aero-inbox-tools'
import { createAeroKanbanTools } from './aero-kanban-tools'
import { AERO_KNOWLEDGE_TOOLS } from './aero-knowledge-tool-schemas'
import { createAeroKnowledgeTools, type AeroPullListener } from './aero-knowledge-tools'
import { recordAeroReturn } from '../../main/aero/aero-knowledge-returns-log'
import { AERO_NYA_TOOLS } from './aero-nya-tool-schemas'
import { createAeroNyaTools } from './aero-nya-tools'

/**
 * Serves AeroFortress's `knowledge` tools (the network, the Kanban boards, Not You Again's recall,
 * remember and check, and the inbox) for the repo at `root` over stdio until the agent hangs up.
 */
export function createAeroKnowledgeMcpServer(
  root: AeroDataRoot,
  version: string,
  options: { readOnly?: boolean } = {}
): Server {
  return buildServer(root, version, options).server
}

function buildServer(
  root: AeroDataRoot,
  version: string,
  options: { readOnly?: boolean; onPull?: AeroPullListener }
): { server: Server; ready: () => Promise<void> } {
  // A pinned location (see `serveAeroKnowledge`) is shared by every tool of this server, which refuses if the mapping moves.
  const knowledge = createAeroKnowledgeTools(root, {}, options.onPull)
  const repo = typeof root === 'string' ? root : root.repo
  const nya = createAeroNyaTools(repo)
  const inbox = createAeroInboxTools(repo)
  const kanban = createAeroKanbanTools(root, {
    autonomyDirectory: getDefaultUserDataPath,
    askApp: askAeroAppCredit
  })
  const server = new Server({ name: 'knowledge', version }, { capabilities: { tools: {} } })
  const allowed = new Set(['query', 'explore', 'read', 'pack', 'nya_recall'])
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      ...AERO_KNOWLEDGE_TOOLS,
      ...AERO_KANBAN_BOARD_TOOLS,
      ...AERO_KANBAN_CARD_TOOLS,
      ...AERO_KANBAN_CARD_WORK_TOOLS,
      ...AERO_NYA_TOOLS,
      ...AERO_INBOX_TOOLS
    ].filter((tool) => !options.readOnly || allowed.has(tool.name))
  }))
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    try {
      if (options.readOnly && !allowed.has(params.name)) {
        throw new Error('This Autopilot knowledge server is read-only')
      }
      const args = params.arguments ?? {}
      const provider = nya.handles(params.name)
        ? nya
        : kanban.handles(params.name)
          ? kanban
          : inbox.handles(params.name)
            ? inbox
            : knowledge
      const text = await provider.call(params.name, args)
      if (params.name === 'nya_recall') {
        options.onPull?.('nya_recall', [])
      }
      return { content: [{ type: 'text', text }], isError: false }
    } catch (error) {
      const reason = errorMessage(error)
      return { content: [{ type: 'text', text: `erro: ${reason}` }], isError: true }
    }
  })
  return { server, ready: () => kanban.ready() }
}

export async function serveAeroKnowledge(
  root: string,
  version: string,
  options: { readOnly?: boolean } = {}
): Promise<void> {
  // The data location is resolved once, at start: a mapping or checkout that cannot be trusted stops the server here.
  const pinned = await pinAeroDataLocation(root)
  const { server, ready } = buildServer(pinned, version, {
    ...options,
    onPull: (op, ids) => void recordAeroReturn(pinned.repo, { kind: 'pull', op, ids })
  })
  await ready()
  const closed = new Promise<void>((resolve) => {
    server.onclose = resolve
  })
  await server.connect(new StdioServerTransport())
  await closed
}
