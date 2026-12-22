import {
  addAeroKanbanCard,
  answerAeroKanbanClarifications,
  moveAeroKanbanCard,
  removeAeroKanbanCard,
  updateAeroKanbanCard
} from '../../shared/aero/aero-kanban-card-ops'
import {
  setAeroKanbanBoardMode,
  setAeroKanbanBoardPipeline,
  setAeroKanbanColumnPipeline
} from '../../shared/aero/aero-kanban-board-ops'
import {
  aeroKanbanTimestamp,
  makeAeroKanbanRef,
  slugifyAeroKanban
} from '../../shared/aero/aero-kanban-identifiers'
import {
  aeroKanbanLinkStems,
  describeAeroKanbanUnblocks,
  linkAeroKanbanCards,
  purgeAeroKanbanRefs,
  unlinkAeroKanbanCards
} from '../../shared/aero/aero-kanban-link-ops'
import { AeroKanbanError } from '../../shared/aero/aero-kanban-tables'
import {
  answersFromArguments,
  cardEditFromArguments,
  optionalString,
  requiredBoardName,
  requiredString,
  type AeroKanbanToolArgs
} from './aero-kanban-tool-arguments'
import type { AeroDataLocator, AeroDataRoot } from '../../main/aero/data-store/aero-data-location'
import { locateAeroKanbanData } from './aero-kanban-primary-location'
import { createAeroKanbanStore } from './aero-kanban-store'
import {
  AERO_KANBAN_CARD_NOT_FOUND,
  changeAeroKanbanBoard,
  renderAeroKanbanBoard,
  type AeroKanbanToolContext,
  type AeroKanbanToolHandler
} from './aero-kanban-tool-context'
import { aeroKanbanCardWorkHandlers } from './aero-kanban-card-work-tools'
import type { AeroAppCredit } from './aero-kanban-triage-credit'
import type { AeroJudge } from './aero-judge-process'
import type { AeroKnowledgeLockOptions } from './aero-knowledge-lock'

export type AeroKanbanTools = {
  handles: (name: string) => boolean
  call: (name: string, args: AeroKanbanToolArgs) => Promise<string>
  /** Pins the locations now (a server's start) instead of at the first call; rejects when they disagree. */
  ready: () => Promise<void>
}

const boardHandlers: Record<string, AeroKanbanToolHandler> = {
  kanban_board: async (context, args) => {
    const name = requiredBoardName(args)
    const document = await context.store.read(slugifyAeroKanban(name))
    if (document === undefined) {
      const board_path = await context.store.boardReportPath(slugifyAeroKanban(name))
      return JSON.stringify({ board: name, exists: false, cards: [], board_path })
    }
    return renderAeroKanbanBoard(context, document)
  },
  kanban_board_create: async (context, args) => {
    const stem = slugifyAeroKanban(requiredBoardName(args))
    const mode = optionalString(args, 'mode')
    const pipeline = optionalString(args, 'pipeline')
    const { document } = await changeAeroKanbanBoard(context, stem, null, (board) => {
      if (mode !== undefined) {
        setAeroKanbanBoardMode(board, mode)
      }
      if (pipeline !== undefined) {
        setAeroKanbanBoardPipeline(board, pipeline)
      }
    })
    return renderAeroKanbanBoard(context, document)
  },
  kanban_board_pipeline: async (context, args) => {
    const stem = slugifyAeroKanban(requiredBoardName(args))
    const { document } = await changeAeroKanbanBoard(context, stem, null, (board) =>
      setAeroKanbanBoardPipeline(board, optionalString(args, 'pipeline') ?? '')
    )
    return renderAeroKanbanBoard(context, document)
  },
  kanban_board_mode: async (context, args) => {
    const stem = slugifyAeroKanban(requiredBoardName(args))
    const mode = requiredString(args, 'mode')
    const { document } = await changeAeroKanbanBoard(context, stem, null, (board) =>
      setAeroKanbanBoardMode(board, mode)
    )
    return renderAeroKanbanBoard(context, document)
  },
  kanban_column_pipeline: async (context, args) => {
    const stem = slugifyAeroKanban(requiredBoardName(args))
    const column = requiredString(args, 'column')
    const { document } = await changeAeroKanbanBoard(context, stem, null, (board) =>
      setAeroKanbanColumnPipeline(board, column, optionalString(args, 'pipeline') ?? '')
    )
    return renderAeroKanbanBoard(context, document)
  }
}

const cardHandlers: Record<string, AeroKanbanToolHandler> = {
  kanban_card_add: async (context, args) => {
    const stem = slugifyAeroKanban(requiredBoardName(args))
    const input = {
      title: requiredString(args, 'title'),
      desc: optionalString(args, 'desc') ?? '',
      pipeline: optionalString(args, 'pipeline') ?? ''
    }
    const { document } = await changeAeroKanbanBoard(context, stem, null, (board) =>
      addAeroKanbanCard(board, input, context.now())
    )
    return renderAeroKanbanBoard(context, document)
  },
  kanban_card_update: async (context, args) => {
    const name = requiredBoardName(args)
    const card = requiredString(args, 'card')
    const edit = cardEditFromArguments(args)
    const { document } = await changeAeroKanbanBoard(
      context,
      slugifyAeroKanban(name),
      AERO_KANBAN_CARD_NOT_FOUND,
      (board) => updateAeroKanbanCard(board, card, edit, context.now())
    )
    return renderAeroKanbanBoard(context, document)
  },
  kanban_card_move: async (context, args) => {
    const name = requiredBoardName(args)
    const card = requiredString(args, 'card')
    const move = {
      column: requiredString(args, 'column'),
      phase: optionalString(args, 'phase'),
      session: optionalString(args, 'session')
    }
    const { document, value } = await changeAeroKanbanBoard(
      context,
      slugifyAeroKanban(name),
      AERO_KANBAN_CARD_NOT_FOUND,
      (board) => moveAeroKanbanCard(board, card, move, context.now())
    )
    if (move.column !== 'done' || value.previousColumn === 'done' || value.blocks.length === 0) {
      return renderAeroKanbanBoard(context, document)
    }
    // Aero nudges each downstream board through its inbox; here the agent that moved the card is told.
    const { boards } = await context.store.readAll()
    const unblocked = describeAeroKanbanUnblocks(
      boards,
      makeAeroKanbanRef(name, card),
      value.title,
      value.blocks
    )
    return renderAeroKanbanBoard(context, document, { unblocked })
  },
  kanban_card_remove: async (context, args) => {
    const name = requiredBoardName(args)
    const card = requiredString(args, 'card')
    const stem = slugifyAeroKanban(name)
    const { result, skipped } = await context.store.transact(
      { required: [stem], all: true },
      (boards) => {
        const document = boards.get(stem)
        if (document === undefined) {
          throw new AeroKanbanError(AERO_KANBAN_CARD_NOT_FOUND)
        }
        removeAeroKanbanCard(document, card)
        const purged = purgeAeroKanbanRefs(boards, makeAeroKanbanRef(name, card))
        // the owning board first, as Aero writes it
        return { changed: [stem, ...purged], result: document }
      }
    )
    return renderAeroKanbanBoard(
      context,
      result,
      skipped.length > 0
        ? {
            skipped_boards: skipped,
            skipped_note:
              'these boards could not be read (they do not parse, or are over 4 MB), so any link to the removed card on them was left in place'
          }
        : {}
    )
  },
  kanban_card_link: async (context, args) => {
    const name = requiredBoardName(args)
    const downstream = `${name}/${requiredString(args, 'card')}`
    const upstream = requiredString(args, 'blocked_by')
    const { result } = await context.store.transact(
      { required: aeroKanbanLinkStems(upstream, downstream) },
      (boards) => ({
        changed: linkAeroKanbanCards(boards, upstream, downstream),
        result: boards.get(slugifyAeroKanban(name))
      })
    )
    if (result === undefined) {
      throw new AeroKanbanError('board not found')
    }
    return renderAeroKanbanBoard(context, result)
  },
  kanban_card_unlink: async (context, args) => {
    const name = requiredBoardName(args)
    const downstream = `${name}/${requiredString(args, 'card')}`
    const upstream = requiredString(args, 'blocked_by')
    const { result } = await context.store.transact(
      { required: aeroKanbanLinkStems(upstream, downstream) },
      (boards) => ({
        changed: unlinkAeroKanbanCards(boards, upstream, downstream),
        result: boards.get(slugifyAeroKanban(name))
      })
    )
    if (result === undefined) {
      throw new AeroKanbanError('board not found')
    }
    return renderAeroKanbanBoard(context, result)
  },
  kanban_card_answer: async (context, args) => {
    const name = requiredBoardName(args)
    const card = requiredString(args, 'card')
    const answers = answersFromArguments(args)
    const stem = slugifyAeroKanban(name)
    const { value } = await changeAeroKanbanBoard(
      context,
      stem,
      `board '${name}' not found`,
      (board) =>
        answerAeroKanbanClarifications(board, card, answers, context.answerVia, context.now())
    )
    return JSON.stringify({
      stored: value,
      via: context.answerVia,
      board_path: await context.store.boardReportPath(stem)
    })
  }
}

const handlers: Record<string, AeroKanbanToolHandler> = {
  ...boardHandlers,
  ...cardHandlers,
  ...aeroKanbanCardWorkHandlers
}

/**
 * The kanban tools of AeroFortress's `knowledge` server for the repo at `root`: same names and
 * arguments, answering with the JSON Aero prints. They write `.aerofortress/kanban` of the repo's
 * primary checkout (see `resolveAeroKanbanRoot`). `workspace` is accepted and ignored: one repo.
 */
export function createAeroKanbanTools(
  root: AeroDataRoot | AeroDataLocator,
  options: {
    lock?: AeroKnowledgeLockOptions
    now?: () => Date
    answerVia?: 'app' | 'agent'
    autonomyDirectory?: () => string
    askApp?: AeroAppCredit
    judge?: () => Promise<AeroJudge>
    authorizeRoot?: (path: string) => Promise<string>
  } = {}
): AeroKanbanTools {
  let context: Promise<AeroKanbanToolContext> | undefined
  const contextOf = (): Promise<AeroKanbanToolContext> => {
    context ??= (async () => {
      const location = await locateAeroKanbanData(root, options.authorizeRoot)
      const clock = options.now ?? (() => new Date())
      return {
        store: createAeroKanbanStore(location, options.lock),
        location,
        answerVia: options.answerVia ?? 'agent',
        autonomyDirectory: options.autonomyDirectory,
        askApp: options.askApp,
        judge: options.judge,
        clock,
        now: () => aeroKanbanTimestamp(clock())
      }
    })()
    return context
  }
  return {
    handles: (name) => Object.hasOwn(handlers, name),
    ready: async () => {
      await contextOf()
    },
    call: async (name, args) => {
      const handler = Object.hasOwn(handlers, name) ? handlers[name] : undefined
      if (!handler) {
        throw new Error(`unknown tool: ${name}`)
      }
      return handler(await contextOf(), args)
    }
  }
}
