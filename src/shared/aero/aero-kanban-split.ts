// Cutting a card that is too big for one run into smaller cards (kanban.rs `split_in`).
import { addAeroKanbanCard, requireAeroKanbanCard } from './aero-kanban-card-ops'
import type { AeroKanbanDocument } from './aero-kanban-document'
import { tidyAeroKanbanText } from './aero-kanban-questions'
import { aeroKanbanKeyOrder } from './aero-kanban-schema'
import {
  AeroKanbanError,
  capChars,
  readString,
  readStrings,
  readTables,
  setKnownKey
} from './aero-kanban-tables'
import { aeroKanbanCardTextHash, trimLikeRust } from './aero-kanban-text-hash'
import type { AeroTomlTable } from './aero-toml-document-writer'

/** Most cards a split makes, and the fewest (one is not a split). */
const MAX_SPLIT = 4
const MIN_SPLIT = 2
const MAX_TITLE_CHARS = 120
const MAX_DESC_CHARS = 4000
const CARD_ORDER = aeroKanbanKeyOrder('card')

export type AeroKanbanPiece = { title: string; desc: string }

/** autopilot.rs `clean_split`: the titled pieces, cut to size; none when they do not make a split. */
export function cleanAeroKanbanSplit(pieces: readonly AeroKanbanPiece[]): AeroKanbanPiece[] {
  const clean = pieces
    .map(({ title, desc }) => ({
      title: tidyAeroKanbanText(title, MAX_TITLE_CHARS),
      desc: capChars(desc, MAX_DESC_CHARS)
    }))
    .filter(({ title }) => title !== '')
    .slice(0, MAX_SPLIT)
  return clean.length < MIN_SPLIT ? [] : clean
}

/** The ids of the cards cut out of `parentId` on this board. */
export function aeroKanbanSplitChildren(document: AeroKanbanDocument, parentId: string): string[] {
  return readTables(document.tree, 'card')
    .filter((card) => readString(card, 'split_from') === parentId)
    .map((card) => readString(card, 'id'))
}

/**
 * Appends the pieces to the first column with `split_from` set; each is triaged like any new card. The
 * parent stays where it is and keeps its own links. At most once per parent: while it has pieces they
 * are final, whatever its text says now. The pieces carry the parent's priority, category, effort,
 * attachments, knowledge, pipeline, blockers and answered questions. A refusal changes nothing.
 */
export function splitAeroKanbanCard(
  document: AeroKanbanDocument,
  parentId: string,
  judgedHash: string,
  given: readonly AeroKanbanPiece[],
  stamp: string
): string[] {
  const parent = requireAeroKanbanCard(document, parentId)
  if (trimLikeRust(readString(parent, 'split_from')) !== '') {
    throw new AeroKanbanError('a card that came out of a split is not split again')
  }
  if (aeroKanbanCardTextHash(parent) !== judgedHash) {
    throw new AeroKanbanError('the card was edited while it was being triaged')
  }
  const existing = aeroKanbanSplitChildren(document, parentId)
  if (existing.length > 0) {
    return existing
  }
  if (readString(parent, 'split_hash') === judgedHash) {
    throw new AeroKanbanError('this card was split before, and its pieces are gone')
  }
  const pieces = cleanAeroKanbanSplit(given)
  if (pieces.length === 0) {
    throw new AeroKanbanError('a split needs at least two cards')
  }
  // an answered question is final for the pieces too
  const answered = readTables(parent, 'clarifications').filter(
    (clarification) => trimLikeRust(readString(clarification, 'answer')) !== ''
  )
  const copies = (tables: AeroTomlTable[]): AeroTomlTable[] => tables.map((table) => ({ ...table }))
  const ids = pieces.map(({ title, desc }) => {
    const pipeline = readString(parent, 'pipeline')
    const id = addAeroKanbanCard(document, { title, desc, pipeline }, stamp)
    const card = requireAeroKanbanCard(document, id)
    const effort = readString(parent, 'effort')
    const inherited: AeroTomlTable = {
      priority: readString(parent, 'priority'),
      category: readString(parent, 'category'),
      attachments: copies(readTables(parent, 'attachments')),
      knowledge: readStrings(parent, 'knowledge'),
      blocked_by: readStrings(parent, 'blocked_by'),
      ...(effort === '' ? {} : { effort }),
      ...(answered.length === 0 ? {} : { clarifications: copies(answered) }),
      split_from: parentId
    }
    for (const [key, value] of Object.entries(inherited)) {
      setKnownKey(card, key, value, CARD_ORDER)
    }
    return id
  })
  setKnownKey(parent, 'split_hash', judgedHash, CARD_ORDER)
  return ids
}
