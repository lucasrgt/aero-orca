import type { AeroCuratorApi } from './aero-curator'
import type { AeroRelationOrigin } from './aero-knowledge-relations'

export type AeroKnowledgeSort = 'relevance' | 'recent'
export type AeroKnowledgeState = 'all' | 'stale' | 'retired'

export type AeroKnowledgeFilter = {
  q: string
  /** Empty means any. */
  type: string
  tag: string
  cell: string
  state: AeroKnowledgeState
  sort: AeroKnowledgeSort
}

export type AeroKnowledgeRow = {
  id: string
  title: string
  cell: string
  type: string
  provenance: string
  updated: string
  links: number
  stale: boolean
  retired: boolean
}

export type AeroKnowledgeEdge = { from: string; to: string; kind: string; inferred: boolean }

export type AeroKnowledgeFacet = { value: string; count: number }

export type AeroKnowledgeList = {
  root: string
  total: number
  stale: number
  matched: number
  /** The best matches only; `matched` says how many there are. */
  rows: AeroKnowledgeRow[]
  /** The links between those rows. */
  edges: AeroKnowledgeEdge[]
  types: AeroKnowledgeFacet[]
  tags: AeroKnowledgeFacet[]
  cells: AeroKnowledgeFacet[]
  unreadable: { path: string; reason: string }[]
}

export type AeroKnowledgeNeighbor = {
  id: string
  title: string
  cell: string
  kind: string
  origin: AeroRelationOrigin
  direction: 'out' | 'in'
}

export type AeroKnowledgeNote = AeroKnowledgeRow & {
  /** What the note's files held when read; a change to it is refused once they differ. */
  revision: string
  body: string
  tags: string[]
  evidence: string | null
  decay: string
  created: string
  validated: string
  neighbors: AeroKnowledgeNeighbor[]
  /** Files of this note with different text, the one shown first; it cannot be saved until one is left. */
  splitFiles: string[]
}

export type AeroKnowledgeDraft = {
  cell: string
  type: string
  title: string
  body: string
  tags: string[]
  provenance: string
  evidence: string
  decay: string
}

export type AeroKnowledgeReview = {
  notes: number
  unlinked: number
  staleTotal: number
  stale: {
    id: string
    title: string
    cell: string
    decay: string
    validated: string
    revision: string
  }[]
  duplicatesTotal: number
  duplicates: { cell: string; notes: { id: string; title: string; updated: string }[] }[]
  split: { id: string; title: string; files: string[] }[]
}

export type AeroScarCard = {
  id: string
  title: string
  lesson: string
  scope: string[]
  tags: string[]
  createdAt: string
  occurrences: { at: string; source?: string; commit?: string }[]
}

/** `initialized` is false when the project never ran `nya init`. */
export type AeroScarList = { initialized: boolean; scars: AeroScarCard[] }

export type AeroKnowledgePanelApi = AeroCuratorApi & {
  /** `refresh` re-checks the files; without it the last parsed store answers, so typing costs no disk. */
  list: (args: {
    path: string
    filter: AeroKnowledgeFilter
    refresh?: boolean
  }) => Promise<AeroKnowledgeList>
  read: (args: { path: string; id: string }) => Promise<AeroKnowledgeNote | null>
  review: (args: { path: string }) => Promise<AeroKnowledgeReview>
  scars: (args: { path: string }) => Promise<AeroScarList>
  create: (args: { path: string; draft: AeroKnowledgeDraft }) => Promise<{ id: string }>
  update: (args: {
    path: string
    id: string
    revision: string
    draft: AeroKnowledgeDraft
  }) => Promise<void>
  remove: (args: { path: string; id: string; revision: string }) => Promise<void>
  validate: (args: { path: string; id: string; revision: string }) => Promise<void>
  /** Keeps one duplicate: it gains a `replaces` link to each of the others, and nothing is deleted. */
  retire: (args: { path: string; keep: string; others: string[] }) => Promise<void>
}
