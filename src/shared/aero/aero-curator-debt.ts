import { aeroIdPrefix } from './aero-item-serializer'
import { countAeroLinks, type AeroKnowledgeIndex } from './aero-knowledge-index'
import {
  AERO_CONSTITUTION_TAG,
  AERO_DIGEST_TAG,
  isAeroItemStale,
  type AeroKnowledgeItem
} from './aero-knowledge-item'

const MIN_DIGEST_MEMBERS = 4
const MAX_DIGEST_MEMBERS = 12
const MAX_ORPHANS = 6

/** One unit of network upkeep the curator may settle besides the exchange itself. */
export type AeroKnowledgeDebt = { key: string; id: string | null; instruction: string }

function newest(items: AeroKnowledgeItem[]): AeroKnowledgeItem[] {
  return [...items].sort((a, b) => (a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0))
}

/**
 * network.rs `health_debt`: cells of four or more notes without a digest, digests older than a
 * member, notes without links, then notes past their lifetime. The first one not in `skipped`.
 */
export function nextAeroKnowledgeDebt(
  index: AeroKnowledgeIndex,
  skipped: ReadonlySet<string>,
  now: Date
): AeroKnowledgeDebt | null {
  const live = index.items.filter((item) => !index.replacedIds.has(item.id))
  const cells = new Map<string, AeroKnowledgeItem[]>()
  const digests = live.filter((item) => item.tags.includes(AERO_DIGEST_TAG))
  for (const item of live) {
    if (!item.tags.includes(AERO_DIGEST_TAG)) {
      const cell = cells.get(item.slug)
      if (cell) {
        cell.push(item)
      } else {
        cells.set(item.slug, [item])
      }
    }
  }
  const members = (cell: string): string =>
    newest(cells.get(cell) ?? [])
      .slice(0, MAX_DIGEST_MEMBERS)
      .map((item) => `${aeroIdPrefix(item.id)} ${item.title}`)
      .join(' · ')
  const digested = new Set(digests.map((item) => item.slug))
  const missing = [...cells]
    .filter(([cell, items]) => items.length >= MIN_DIGEST_MEMBERS && !digested.has(cell))
    .sort(([, a], [, b]) => b.length - a.length)
  for (const [cell, items] of missing) {
    const key = `digest:${cell}`
    if (!skipped.has(key)) {
      return {
        key,
        id: null,
        instruction: `Cell '${cell}' has ${items.length} items and NO digest. Op: create, slug '${cell}', type 'doc', title 'Digesto — ${cell}', tags ['${AERO_DIGEST_TAG}'], body = a short MAP of the cell citing member ids: ${members(cell)}`
      }
    }
  }
  for (const digest of digests) {
    const key = `item:${digest.id}`
    const changed = (cells.get(digest.slug) ?? []).some((item) => item.updated > digest.updated)
    if (changed && !skipped.has(key)) {
      return {
        key,
        id: digest.id,
        instruction: `The digest id:${aeroIdPrefix(digest.id)} of cell '${digest.slug}' is STALE. Op: update (that id) rewriting the body as the cell's CURRENT map, citing member ids: ${members(digest.slug)}`
      }
    }
  }
  const orphans = newest(live)
    .filter(
      (item) =>
        countAeroLinks(index, item.id) === 0 &&
        !item.tags.includes(AERO_DIGEST_TAG) &&
        !item.tags.includes(AERO_CONSTITUTION_TAG)
    )
    .slice(0, MAX_ORPHANS)
  for (const item of orphans) {
    const key = `item:${item.id}`
    if (!skipped.has(key)) {
      return {
        key,
        id: item.id,
        instruction: `Item id:${aeroIdPrefix(item.id)} "${item.title}" [${item.slug}] has no links. ONLY if it clearly relates to one of the existing items, op: link (from it, to that item's id, kind references or depends_on). Never force a link.`
      }
    }
  }
  const stale = live.find(
    (item) => isAeroItemStale(item.decay, item.validated, now) && !skipped.has(`item:${item.id}`)
  )
  return stale
    ? {
        key: `item:${stale.id}`,
        id: stale.id,
        instruction: `Item id:${aeroIdPrefix(stale.id)} "${stale.title}" [${stale.slug}] is past its lifetime. ONLY if this exchange confirms it still holds, op: validate (that id). Never validate blindly.`
      }
    : null
}
