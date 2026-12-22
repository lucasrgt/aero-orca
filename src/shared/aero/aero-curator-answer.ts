import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { AeroCuratorChange } from './aero-curator'
import { AERO_LINK_KINDS } from './aero-knowledge-edits'
import type { AeroCuratorPool } from './aero-curator-pool'
import { redactAeroCuratorText } from './aero-curator-text'
import { aeroIdPrefix, toAeroSingleLine } from './aero-item-serializer'
import {
  AERO_CONSTITUTION_TAG,
  AERO_DIGEST_TAG,
  AERO_PROVENANCES,
  normalizeAeroItemType,
  normalizeAeroSlug,
  type AeroKnowledgeItem
} from './aero-knowledge-item'

/** Three operations from the exchange and one of upkeep. */
const MAX_OPS = 4

const text = lazyZodSchema(() => z.string().trim().min(1))
const Written = lazyZodSchema(() =>
  z.object({
    type: text,
    title: text,
    body: text,
    tags: z.array(z.string()).optional(),
    provenance: z.enum(AERO_PROVENANCES).catch('inferido'),
    evidence: z.string().optional()
  })
)
const Op = lazyZodSchema(() =>
  z.discriminatedUnion('op', [
    z.object({ op: z.literal('create'), slug: text, ...Written.shape }),
    z.object({ op: z.literal('update'), id: text, ...Written.shape }),
    z.object({ op: z.literal('validate'), id: text }),
    z.object({ op: z.literal('link'), from: text, to: text, kind: z.enum(AERO_LINK_KINDS) })
  ])
)

function parseObject(raw: string): unknown {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  try {
    return start === -1 || end <= start ? null : JSON.parse(raw.slice(start, end + 1))
  } catch {
    return null
  }
}

function draftOf(op: z.infer<typeof Written>, item: AeroKnowledgeItem | null) {
  // Constitution notes reach every agent's context: the curator neither makes nor unmakes one.
  const given = (op.tags ?? [])
    .map((tag) => redactAeroCuratorText(toAeroSingleLine(tag).replaceAll(',', ' ').trim()))
    .filter((tag) => tag && tag !== AERO_CONSTITUTION_TAG)
  // An empty value in the answer means the model said nothing about it, never "erase it".
  const proposed = given.length > 0 ? given : (item?.tags ?? [])
  const evidence = toAeroSingleLine(op.evidence ?? '').trim()
  const kept = (item?.tags ?? []).filter(
    (tag) => tag === AERO_CONSTITUTION_TAG || tag === AERO_DIGEST_TAG
  )
  return {
    type: normalizeAeroItemType(op.type),
    title: redactAeroCuratorText(toAeroSingleLine(op.title)),
    body: redactAeroCuratorText(op.body),
    tags: [...new Set([...kept, ...proposed])],
    provenance: op.provenance,
    evidence: evidence ? redactAeroCuratorText(evidence) : (item?.evidence ?? ''),
    decay: item?.decay ?? 'stable'
  }
}

/**
 * The operations in a curator's answer, against the notes it was shown: an id outside `pool` drops
 * the operation, so does an update of a note it saw only an excerpt of, an update stays in its
 * note's cell, and anything malformed is ignored. Null when the answer is not the object asked for.
 */
export function parseAeroCuratorAnswer(
  raw: string,
  pool: AeroCuratorPool,
  revisionOf: (id: string) => string
): AeroCuratorChange[] | null {
  const answer = z.object({ ops: z.array(z.unknown()) }).safeParse(parseObject(raw))
  if (!answer.success) {
    return null
  }
  const find = (given: string): AeroKnowledgeItem | undefined => {
    const id = given.replace(/^id:/, '').trim()
    const found = pool.items.filter((item) => item.id === id || aeroIdPrefix(item.id) === id)
    return found.length === 1 ? found[0] : undefined
  }
  return answer.data.ops.slice(0, MAX_OPS).flatMap((given): AeroCuratorChange[] => {
    const op = Op.safeParse(given)
    if (!op.success) {
      return []
    }
    let change: unknown
    if (op.data.op === 'create') {
      change = {
        op: 'create',
        draft: { cell: normalizeAeroSlug(op.data.slug), ...draftOf(op.data, null) }
      }
    } else if (op.data.op === 'link') {
      const from = find(op.data.from)
      const to = find(op.data.to)
      const { kind } = op.data
      const known = from?.links.some((link) => link.kind === kind && link.to === to?.id)
      change =
        from && to && from !== to && !known ? { op: 'link', from: from.id, to: to.id, kind } : null
    } else {
      const item = find(op.data.id)
      const target = item && { id: item.id, revision: revisionOf(item.id) }
      if (item && op.data.op === 'update') {
        change = pool.editable.has(item.id)
          ? { op: 'update', ...target, draft: { cell: item.slug, ...draftOf(op.data, item) } }
          : null
      } else {
        change = target && { op: 'validate', ...target }
      }
    }
    const checked = AeroCuratorChange.safeParse(change)
    return checked.success ? [checked.data] : []
  })
}

/** What a change is about: one waiting proposal per subject, and a dismissed one is not repeated. */
export function aeroCuratorSubject(change: AeroCuratorChange): string {
  switch (change.op) {
    case 'create':
      return change.draft.tags.includes(AERO_DIGEST_TAG)
        ? `digest:${change.draft.cell}`
        : `create:${change.draft.cell}:${change.draft.title.toLowerCase()}`
    case 'link':
      return `item:${change.from}`
    case 'update':
    case 'validate':
      return `item:${change.id}`
  }
}
