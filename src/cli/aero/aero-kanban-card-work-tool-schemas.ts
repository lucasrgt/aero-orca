import type { AeroKnowledgeToolDefinition } from './aero-knowledge-tool-schemas'
import { WORKSPACE_PROPERTY } from './aero-knowledge-tool-schemas'

/** The card tools of AeroFortress's `knowledge` server that store a file or run a triage. */
export const AERO_KANBAN_CARD_WORK_TOOLS: AeroKnowledgeToolDefinition[] = [
  {
    name: 'kanban_card_attach',
    description:
      "Attach a FILE to a card's dossier (image / pdf / doc) for later reading. `src` (the absolute path of a local file of at most 16 MB, inside this project, one of its worktrees, this chat's scratch folder (any chat's, when chats share this server) or the app's folder of files attached to chats; links, files with other hard links and files that look like secrets are refused) is copied into the card's attachment folder and recorded on the card, and any session working on the card gets it with an absolute path to Read. Use when the user asks you to attach a document/image to a task, or when you produce a file a task should carry. `note` is an optional hint about what the file is. Returns the updated board.",
    inputSchema: {
      type: 'object',
      properties: {
        board: { type: 'string' },
        card: { type: 'string', description: 'the card id' },
        src: {
          type: 'string',
          description: 'absolute path to the existing file to attach'
        },
        note: {
          type: 'string',
          description: 'optional note about what the file is, for whoever works on the card'
        },
        workspace: WORKSPACE_PROPERTY
      },
      required: ['board', 'card', 'src']
    }
  },
  {
    name: 'kanban_card_triage',
    description:
      "Triage a kanban card against the Autopilot Definition of Ready and store the result on the card as `readiness`. The user's own judge answers eight binary checks plus a refined `spec` (a user story, 1-6 Given/When/Then criteria, the technical `assumptions` it decided itself), at most 2 one-click product questions and, for a card too big for one run, a split into 2-4 smaller cards (new cards with `split_from`); a spec the user edited is kept. The VERDICT and SCORE are then computed deterministically: ready, ready-with-plan-gate, needs-clarification, human or split. Advisory: it routes the card, it is never a gate. It spends the user's AI credit, so it is refused while the user's Stop is engaged, without a project grant (Suggest or higher), outside the credit windows or past the weekly or temporary ceiling, and while Autopilot runs the card. A card whose verdict still matches its text is not judged again: its readiness is returned as it is. On failure the card is left untouched and an error is returned. Returns the readiness. Takes up to a few minutes.",
    inputSchema: {
      type: 'object',
      properties: {
        board: { type: 'string' },
        card: { type: 'string', description: 'the card id' },
        workspace: WORKSPACE_PROPERTY
      },
      required: ['board', 'card']
    }
  }
]
