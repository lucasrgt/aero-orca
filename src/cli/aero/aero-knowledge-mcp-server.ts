import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Server,
  StdioServerTransport
} from '../../main/aero/aero-knowledge-mcp-sdk'
import { AERO_KANBAN_BOARD_TOOLS } from './aero-kanban-board-tool-schemas'
import { AERO_KANBAN_CARD_TOOLS } from './aero-kanban-card-tool-schemas'
import { pinAeroDataLocation } from './aero-data-location'
import { createAeroKanbanTools } from './aero-kanban-tools'
import { AERO_KNOWLEDGE_TOOLS } from './aero-knowledge-tool-schemas'
import { createAeroKnowledgeTools } from './aero-knowledge-tools'
import { AERO_NYA_TOOLS } from './aero-nya-tool-schemas'
import { createAeroNyaTools } from './aero-nya-tools'

/**
 * Serves AeroFortress's `knowledge` tools (the network, the Kanban boards, and Not You Again's recall,
 * remember and check) for the repo at `root` over stdio until the agent hangs up.
 */
export function createAeroKnowledgeMcpServer(
  root: string,
  version: string,
  options: { readOnly?: boolean } = {}
): Server {
  // The data location is resolved once: every tool of this server uses it, or refuses if the mapping moves.
  const location = pinAeroDataLocation(root)
  const knowledge = createAeroKnowledgeTools(location)
  const nya = createAeroNyaTools(root)
  const kanban = createAeroKanbanTools(location)
  const server = new Server({ name: 'knowledge', version }, { capabilities: { tools: {} } })
  const allowed = new Set(['query', 'explore', 'read', 'pack', 'nya_recall'])
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      ...AERO_KNOWLEDGE_TOOLS,
      ...AERO_KANBAN_BOARD_TOOLS,
      ...AERO_KANBAN_CARD_TOOLS,
      ...AERO_NYA_TOOLS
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
          : knowledge
      const text = await provider.call(params.name, args)
      return { content: [{ type: 'text', text }], isError: false }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      return { content: [{ type: 'text', text: `erro: ${reason}` }], isError: true }
    }
  })
  return server
}

export async function serveAeroKnowledge(
  root: string,
  version: string,
  options: { readOnly?: boolean } = {}
): Promise<void> {
  const server = createAeroKnowledgeMcpServer(root, version, options)
  const closed = new Promise<void>((resolve) => {
    server.onclose = resolve
  })
  await server.connect(new StdioServerTransport())
  await closed
}
