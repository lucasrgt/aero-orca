import type { AeroIndexSteps } from './aero-index-steps'
import { aeroIdPrefix, slugifyAeroTitle } from './aero-item-serializer'
import type { AeroKnowledgeItem } from './aero-knowledge-item'

export type AeroRelationOrigin = 'explicita' | 'inferida'

export type AeroRelation = {
  from: string
  to: string
  kind: string
  origin: AeroRelationOrigin
}

const MIN_CITED_TITLE_CHARS = 12
const MAX_ITEMS_FOR_TITLE_CITATIONS = 1500
const MAX_WIKI_TOKEN_BYTES = 80
const ID_PREFIX_CHARS = 8

/** network.rs `wiki_tokens`: the `[[...]]` references in a body. */
function wikiTokens(body: string): string[] {
  const tokens: string[] = []
  let rest = body
  for (;;) {
    const open = rest.indexOf('[[')
    if (open === -1) {
      return tokens
    }
    rest = rest.slice(open + 2)
    const close = rest.indexOf(']]')
    if (close === -1) {
      return tokens
    }
    const token = rest.slice(0, close).trim()
    if (token.length > 0 && Buffer.byteLength(token) <= MAX_WIKI_TOKEN_BYTES) {
      tokens.push(token)
    }
    rest = rest.slice(close + 2)
  }
}

type TitleForms = { lower: string; slug: string }

/** First item a `[[wiki]]` token names: by the start of its id, its whole title, or its title slug. */
function wikiTokenResolver(
  items: readonly AeroKnowledgeItem[],
  titles: readonly TitleForms[]
): (token: string) => AeroKnowledgeItem | undefined {
  const byTitle = new Map<string, number>()
  const bySlug = new Map<string, number>()
  titles.forEach(({ lower, slug }, position) => {
    if (!byTitle.has(lower)) {
      byTitle.set(lower, position)
    }
    if (!bySlug.has(slug)) {
      bySlug.set(slug, position)
    }
  })
  const byIdStart = new Map<number, Map<string, number>>()
  const idsStartingWith = (length: number): Map<string, number> => {
    let starts = byIdStart.get(length)
    if (!starts) {
      starts = new Map()
      for (const [position, { id }] of items.entries()) {
        const start = id.slice(0, length)
        if (id.length >= length && !starts.has(start)) {
          starts.set(start, position)
        }
      }
      byIdStart.set(length, starts)
    }
    return starts
  }
  return (token) => {
    const lower = token.toLowerCase()
    const slug = slugifyAeroTitle(token)
    const first = Math.min(
      idsStartingWith(lower.length).get(lower) ?? Infinity,
      byTitle.get(lower) ?? Infinity,
      (slug.length > 0 ? bySlug.get(slug) : undefined) ?? Infinity
    )
    return items[first]
  }
}

const HASH_BASE = 0x01000193
const HASH_FILTER_SIZE = 1 << 18

/**
 * Finds every title appearing anywhere in a text in one pass over the text: a rolling hash of
 * `MIN_CITED_TITLE_CHARS` units picks the few titles that may start there, then those are compared.
 */
function titleFinder(
  titles: readonly { lower: string; position: number }[]
): (text: string, found: Set<number>) => void {
  let leading = 1
  for (let step = 1; step < MIN_CITED_TITLE_CHARS; step += 1) {
    leading = Math.imul(leading, HASH_BASE)
  }
  const filter = new Uint8Array(HASH_FILTER_SIZE)
  const byStart = new Map<number, { lower: string; position: number }[]>()
  for (const title of titles) {
    let hash = 0
    for (let at = 0; at < MIN_CITED_TITLE_CHARS; at += 1) {
      hash = (Math.imul(hash, HASH_BASE) + title.lower.charCodeAt(at)) | 0
    }
    filter[hash & (HASH_FILTER_SIZE - 1)] = 1
    const sharing = byStart.get(hash)
    if (sharing) {
      sharing.push(title)
    } else {
      byStart.set(hash, [title])
    }
  }
  return (text, found) => {
    let hash = 0
    for (let at = 0; titles.length > 0 && at < text.length; at += 1) {
      if (at >= MIN_CITED_TITLE_CHARS) {
        hash = (hash - Math.imul(text.charCodeAt(at - MIN_CITED_TITLE_CHARS), leading)) | 0
      }
      hash = (Math.imul(hash, HASH_BASE) + text.charCodeAt(at)) | 0
      if (at >= MIN_CITED_TITLE_CHARS - 1 && filter[hash & (HASH_FILTER_SIZE - 1)] === 1) {
        for (const { lower, position } of byStart.get(hash) ?? []) {
          if (!found.has(position) && text.startsWith(lower, at + 1 - MIN_CITED_TITLE_CHARS)) {
            found.add(position)
          }
        }
      }
    }
  }
}

/** Which UTF-16 units appear in any id prefix: a window holding another one cannot be a citation. */
function prefixUnits(owners: ReadonlyMap<string, number[]>): Set<number> {
  const units = new Set<number>()
  for (const prefix of owners.keys()) {
    for (let at = 0; at < prefix.length; at += 1) {
      units.add(prefix.charCodeAt(at))
    }
  }
  return units
}

/** The positions of the items whose 8-character id prefix appears anywhere in `body`. */
function citedIdPrefixes(
  body: string,
  owners: ReadonlyMap<string, number[]>,
  units: ReadonlySet<number>
): Set<number> {
  const cited = new Set<number>()
  let run = 0
  for (let at = 0; at < body.length; at += 1) {
    run = units.has(body.charCodeAt(at)) ? run + 1 : 0
    if (run >= ID_PREFIX_CHARS) {
      const start = at + 1 - ID_PREFIX_CHARS
      for (const owner of owners.get(body.slice(start, at + 1)) ?? []) {
        cited.add(owner)
      }
    }
  }
  return cited
}

/**
 * network.rs `reindex` + `infer_edges`: the explicit `links:` edges, then a `references` edge for
 * every body that names another item by `[[wiki]]` token, by id prefix, or by its whole title.
 */
export function* aeroRelationSteps(
  items: readonly AeroKnowledgeItem[]
): AeroIndexSteps<AeroRelation[]> {
  const relations: AeroRelation[] = []
  const seen = new Set<string>()
  for (const item of items) {
    for (const link of item.links) {
      relations.push({ from: item.id, to: link.to, kind: link.kind, origin: 'explicita' })
      seen.add(`${item.id}\u0000${link.to}`)
    }
  }
  const addInferred = (from: string, to: string): void => {
    const key = `${from}\u0000${to}`
    if (from !== to && !seen.has(key)) {
      seen.add(key)
      relations.push({ from, to, kind: 'references', origin: 'inferida' })
    }
  }
  const owners = new Map<string, number[]>()
  items.forEach((item, position) => {
    const prefix = aeroIdPrefix(item.id)
    const sharing = owners.get(prefix)
    if (sharing) {
      sharing.push(position)
    } else {
      owners.set(prefix, [position])
    }
  })
  const units = prefixUnits(owners)
  const titles: TitleForms[] = []
  for (const item of items) {
    titles.push({ lower: item.title.toLowerCase(), slug: slugifyAeroTitle(item.title) })
    yield
  }
  const resolveWikiToken = wikiTokenResolver(items, titles)
  const citableTitles =
    items.length <= MAX_ITEMS_FOR_TITLE_CITATIONS
      ? titles.flatMap(({ lower }, position) =>
          [...lower].length >= MIN_CITED_TITLE_CHARS ? [{ lower, position }] : []
        )
      : []
  const findTitles = titleFinder(citableTitles)
  for (const [own, item] of items.entries()) {
    yield
    for (const token of wikiTokens(item.body)) {
      const target = resolveWikiToken(token)
      if (target) {
        addInferred(item.id, target.id)
      }
    }
    const lowerBody = item.body.toLowerCase()
    const cited = citedIdPrefixes(lowerBody, owners, units)
    findTitles(lowerBody, cited)
    for (const position of [...cited].sort((a, b) => a - b)) {
      if (position !== own) {
        addInferred(item.id, items[position].id)
      }
    }
  }
  return relations
}

export function countAeroDegrees(relations: readonly AeroRelation[]): Map<string, number> {
  const degrees = new Map<string, number>()
  for (const relation of relations) {
    degrees.set(relation.from, (degrees.get(relation.from) ?? 0) + 1)
    if (relation.to !== relation.from) {
      degrees.set(relation.to, (degrees.get(relation.to) ?? 0) + 1)
    }
  }
  return degrees
}
