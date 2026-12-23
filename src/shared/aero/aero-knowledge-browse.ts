import { slugifyAeroTitle } from './aero-item-serializer'
import { countAeroLinks, type AeroKnowledgeIndex } from './aero-knowledge-index'
import { isAeroItemStale, type AeroKnowledgeItem } from './aero-knowledge-item'
import type {
  AeroKnowledgeFacet,
  AeroKnowledgeFilter,
  AeroKnowledgeList,
  AeroKnowledgeNeighbor,
  AeroKnowledgeNote,
  AeroKnowledgeReview,
  AeroKnowledgeRow
} from './aero-knowledge-panel'
import { aeroBaseScore, aeroCentralityBoost } from './aero-knowledge-query'

const MAX_ROWS = 100
const MAX_FACETS = 50
const MAX_NEIGHBORS = 40
/** network.rs `curation_queue`: at most forty stale notes are lined up at once. */
const MAX_REVIEW_STALE = 40
const MAX_REVIEW_DUPLICATES = 20
const MAX_DUPLICATE_MEMBERS = 20
const RETIRED_PENALTY = 0.45

type Searchable = { item: AeroKnowledgeItem; title: string; text: string }

// Lowercased once per parsed store, so a keystroke only scans strings already in memory.
const searchable = new WeakMap<AeroKnowledgeIndex, Searchable[]>()

function searchableItems(index: AeroKnowledgeIndex): Searchable[] {
  let items = searchable.get(index)
  if (!items) {
    items = index.items.map((item) => ({
      item,
      title: item.title.toLowerCase(),
      text: `${item.title}\n${item.slug}\n${item.tags.join('\n')}\n${item.body}`.toLowerCase()
    }))
    searchable.set(index, items)
  }
  return items
}

function rowOf(index: AeroKnowledgeIndex, item: AeroKnowledgeItem, now: Date): AeroKnowledgeRow {
  return {
    id: item.id,
    title: item.title,
    cell: item.slug,
    type: item.type,
    provenance: item.provenance,
    updated: item.updated,
    links: countAeroLinks(index, item.id),
    stale: isAeroItemStale(item.decay, item.validated, now),
    retired: index.replacedIds.has(item.id)
  }
}

function facets(values: Iterable<string>): AeroKnowledgeFacet[] {
  const counts = new Map<string, number>()
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  return [...counts]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : 1))
    .slice(0, MAX_FACETS)
}

function newestFirst(a: { updated: string }, b: { updated: string }): number {
  return a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0
}

/** The Knowledge page's list: every word must appear somewhere in the note, title matches first. */
export function browseAeroKnowledge(
  index: AeroKnowledgeIndex,
  filter: AeroKnowledgeFilter,
  now: Date
): Omit<AeroKnowledgeList, 'root' | 'unreadable'> {
  const words = filter.q.toLowerCase().split(/\s+/).filter(Boolean)
  const stale = (item: AeroKnowledgeItem): boolean =>
    isAeroItemStale(item.decay, item.validated, now)
  const matches = searchableItems(index).filter(
    ({ item, text }) =>
      (!filter.type || item.type === filter.type) &&
      (!filter.tag || item.tags.includes(filter.tag)) &&
      (!filter.cell || item.slug === filter.cell || item.slug.startsWith(`${filter.cell}/`)) &&
      (filter.state !== 'stale' || (stale(item) && !index.replacedIds.has(item.id))) &&
      (filter.state !== 'retired' || index.replacedIds.has(item.id)) &&
      words.every((word) => text.includes(word))
  )
  const ranked = matches.map(({ item, title }) => ({
    item,
    updated: item.updated,
    inTitle: words.length > 0 && words.every((word) => title.includes(word)) ? 1 : 0,
    score:
      aeroBaseScore(item, now) *
      aeroCentralityBoost(countAeroLinks(index, item.id)) *
      (index.replacedIds.has(item.id) ? RETIRED_PENALTY : 1)
  }))
  ranked.sort((a, b) =>
    filter.sort === 'recent'
      ? newestFirst(a, b)
      : b.inTitle - a.inTitle || b.score - a.score || newestFirst(a, b)
  )
  const rows = ranked.slice(0, MAX_ROWS).map(({ item }) => rowOf(index, item, now))
  const listed = new Set(rows.map(({ id }) => id))
  // A note can state one link twice.
  const edges = new Map(
    index.relations
      .filter(({ from, to }) => from !== to && listed.has(from) && listed.has(to))
      .map(({ from, to, kind, origin }) => [
        `${from} ${to} ${kind}`,
        { from, to, kind, inferred: origin === 'inferida' }
      ])
  )
  return {
    total: index.items.length,
    stale: index.items.filter((item) => stale(item) && !index.replacedIds.has(item.id)).length,
    matched: ranked.length,
    rows,
    edges: [...edges.values()],
    types: facets(index.items.map((item) => item.type)),
    tags: facets(index.items.flatMap((item) => item.tags)),
    cells: facets(index.items.map((item) => item.slug))
  }
}

function neighborsOf(index: AeroKnowledgeIndex, id: string): AeroKnowledgeNeighbor[] {
  const neighbors: AeroKnowledgeNeighbor[] = []
  for (const relation of index.relations) {
    const direction = relation.from === id ? 'out' : relation.to === id ? 'in' : null
    const other = direction && index.byId.get(direction === 'out' ? relation.to : relation.from)
    if (direction && other) {
      neighbors.push({
        id: other.id,
        title: other.title,
        cell: other.slug,
        kind: relation.kind,
        origin: relation.origin,
        direction
      })
    }
    if (neighbors.length === MAX_NEIGHBORS) {
      break
    }
  }
  return neighbors
}

export function readAeroKnowledgeNote(
  index: AeroKnowledgeIndex,
  id: string,
  now: Date
): Omit<AeroKnowledgeNote, 'revision' | 'splitFiles'> | null {
  const item = index.byId.get(id)
  return item
    ? {
        ...rowOf(index, item, now),
        body: item.body,
        tags: item.tags,
        evidence: item.evidence,
        decay: item.decay,
        created: item.created,
        validated: item.validated,
        neighbors: neighborsOf(index, id)
      }
    : null
}

/**
 * network.rs `curation_queue`: what needs a person. Stale notes, longest unchecked first, and groups
 * with one normalized title in one cell. A retired note asks for nobody's eyes.
 */
export function reviewAeroKnowledge(
  index: AeroKnowledgeIndex,
  now: Date,
  revisionOf: (id: string) => string
): Omit<AeroKnowledgeReview, 'split'> {
  const live = index.items.filter((item) => !index.replacedIds.has(item.id))
  const stale = live
    .filter((item) => isAeroItemStale(item.decay, item.validated, now))
    .sort((a, b) => (a.validated < b.validated ? -1 : a.validated > b.validated ? 1 : 0))
  const groups = new Map<string, AeroKnowledgeItem[]>()
  for (const item of live) {
    const key = `${item.slug}\u0000${slugifyAeroTitle(item.title)}`
    const group = groups.get(key)
    if (group) {
      group.push(item)
    } else {
      groups.set(key, [item])
    }
  }
  const duplicates = [...groups.values()].filter((group) => group.length > 1)
  return {
    notes: index.items.length,
    unlinked: live.filter((item) => countAeroLinks(index, item.id) === 0).length,
    staleTotal: stale.length,
    stale: stale.slice(0, MAX_REVIEW_STALE).map((item) => ({
      id: item.id,
      title: item.title,
      cell: item.slug,
      decay: item.decay,
      validated: item.validated,
      revision: revisionOf(item.id)
    })),
    duplicatesTotal: duplicates.length,
    duplicates: duplicates.slice(0, MAX_REVIEW_DUPLICATES).map((group) => ({
      cell: group[0].slug,
      notes: group
        .sort(newestFirst)
        .slice(0, MAX_DUPLICATE_MEMBERS)
        .map(({ id, title, updated }) => ({ id, title, updated }))
    }))
  }
}
