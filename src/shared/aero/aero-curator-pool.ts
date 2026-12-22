import { tokenizeAeroText, type AeroBm25Index } from './aero-bm25-search'
import type { AeroKnowledgeDebt } from './aero-curator-debt'
import type { AeroCuratorExchange } from './aero-curator-prompt'
import { redactAeroCuratorText } from './aero-curator-text'
import type { AeroKnowledgeIndex } from './aero-knowledge-index'
import type { AeroKnowledgeItem } from './aero-knowledge-item'

const MAX_QUERY_WORDS = 40
const MAX_RELATED = 24
const MAX_POOL = 30
const MAX_EDITABLE = 6
const MAX_EDITABLE_CHARS = 4000
const MAX_EDITABLE_TOTAL_CHARS = 16_000
const DOCUMENTS_PER_SLICE = 200
const FIELD_WEIGHTS = { title: 8, tags: 4, slug: 2, body: 1 }

/** `editable` are the notes shown whole: only those may be rewritten. */
export type AeroCuratorPool = { items: AeroKnowledgeItem[]; editable: ReadonlySet<string> }

/** One pass over the indexed tokens, given back to the event loop between slices of notes. */
async function relatedIds(index: AeroBm25Index, words: readonly string[]): Promise<string[]> {
  const wanted = new Map(words.map((word, position) => [word, position]))
  const seenIn = words.map(() => 0)
  const matches: { id: string; length: number; counts: number[] }[] = []
  for (const [position, document] of index.documents.entries()) {
    if (position > 0 && position % DOCUMENTS_PER_SLICE === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
    const counts = new Map<number, number>()
    for (const field of ['title', 'tags', 'slug', 'body'] as const) {
      for (const token of document.fields[field]) {
        const word = wanted.get(token)
        if (word !== undefined) {
          counts.set(word, (counts.get(word) ?? 0) + FIELD_WEIGHTS[field])
        }
      }
    }
    if (counts.size > 0) {
      for (const word of counts.keys()) {
        seenIn[word] += 1
      }
      matches.push({
        id: document.id,
        length: document.length,
        counts: words.map((_, word) => counts.get(word) ?? 0)
      })
    }
  }
  const total = index.documents.length
  const weights = seenIn.map((seen) => Math.log(1 + (total - seen + 0.5) / (seen + 0.5)))
  return matches
    .map(({ id, length, counts }) => {
      const norm = 1.2 * (0.25 + (0.75 * length) / Math.max(index.averageLength, 1))
      const score = counts.reduce(
        (sum, count, word) => sum + (weights[word] * count * 2.2) / (count + norm),
        0
      )
      return { id, score }
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_RELATED)
    .map(({ id }) => id)
}

function isEditable(item: AeroKnowledgeItem): boolean {
  const text = [item.title, item.evidence ?? '', item.tags.join('\n'), item.body].join('\n')
  // Rewriting a note from a cut or redacted copy would lose what was left out.
  return [...item.body].length <= MAX_EDITABLE_CHARS && redactAeroCuratorText(text) === text
}

/** The notes the curator sees: the one upkeep is owed on, those related to the exchange, the newest. */
export async function aeroCuratorPool(
  index: AeroKnowledgeIndex,
  exchange: AeroCuratorExchange,
  debt: AeroKnowledgeDebt | null
): Promise<AeroCuratorPool> {
  const words = [
    ...new Set(
      tokenizeAeroText(`${exchange.user}\n${exchange.answer}`).filter((word) => word.length > 3)
    )
  ].slice(0, MAX_QUERY_WORDS)
  const related = words.length > 0 ? await relatedIds(index.search, words) : []
  const recent = index.items
    .toSorted((a, b) => (a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0))
    .slice(0, MAX_POOL)
    .map((item) => item.id)
  const ids = new Set([...(debt?.id ? [debt.id] : []), ...related, ...recent])
  const items = [...ids]
    .flatMap((id) => {
      const item = index.byId.get(id)
      return item && !index.replacedIds.has(id) ? [item] : []
    })
    .slice(0, MAX_POOL)
  const editable = new Set<string>()
  let room = MAX_EDITABLE_TOTAL_CHARS
  for (const item of items) {
    if (editable.size < MAX_EDITABLE && item.body.length <= room && isEditable(item)) {
      editable.add(item.id)
      room -= item.body.length
    }
  }
  return { items, editable }
}
