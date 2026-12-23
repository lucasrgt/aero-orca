import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { AERO_RADAR_LENSES } from './aero-radar-settings'
import { isRadarUrl, radarLine, radarText } from './aero-radar-text'
import {
  AERO_RADAR_ROLES,
  AERO_RADAR_VERDICTS,
  newAeroRadarFinding,
  type AeroRadarBoard,
  type AeroRadarFinding,
  type AeroRadarPilot
} from './aero-radar-tree'

export const AERO_RADAR_MAX_SCAN = 12
export const AERO_RADAR_MAX_DIG = 5
export const AERO_RADAR_MAX_TITLE = 140
export const AERO_RADAR_MAX_SUMMARY = 1200
export const AERO_RADAR_MAX_STEP = 400
export const AERO_RADAR_MAX_SHORT = 200
const MAX_SOURCES = 6
const MAX_TAKE = 600
const MAX_NEEDS = 20
const MAX_HOW_TO_RUN = 1000
const MAX_BRL = 1_000_000
/** The legal risk of an answer without an ethics review: the worst, which kills the idea. */
const LEGAL_RISK_UNKNOWN = 5

const string = { type: 'string' }
const integer = { type: 'integer' }
const object = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false
})

export const AERO_RADAR_FINDINGS_SCHEMA = JSON.stringify(
  object({
    findings: {
      type: 'array',
      items: object({
        lens: string,
        title: string,
        summary: string,
        sources: { type: 'array', items: object({ title: string, url: string }) },
        confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
        potential: string,
        effort: string,
        next_step: string,
        monthly_brl_low: integer,
        monthly_brl_high: integer,
        months_to_first_income: { type: 'number' },
        hours_per_week: { type: 'number' },
        capital_brl: integer,
        complexity: integer,
        evidence_strength: integer
      })
    }
  })
)

export const AERO_RADAR_BOARD_SCHEMA = JSON.stringify(
  object({
    advisors: {
      type: 'array',
      items: object({ role: { type: 'string', enum: AERO_RADAR_ROLES }, take: string })
    },
    scores: object({
      autonomy: integer,
      saturation: integer,
      user_effort: integer,
      credential_barrier: integer,
      legal_risk: integer,
      demand: integer
    }),
    verdict: { type: 'string', enum: AERO_RADAR_VERDICTS },
    rationale: string,
    next_question: string
  })
)

export const AERO_RADAR_PILOT_SCHEMA = JSON.stringify(
  object({ summary: string, how_to_run: string, needs: { type: 'array', items: string } })
)

const Fields = lazyZodSchema(() => z.record(z.string(), z.unknown()))
export const fieldsOf = (value: unknown): Record<string, unknown> =>
  Fields.safeParse(value).data ?? {}
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** A JSON number, or text that holds one. */
export function numberOf(value: unknown): number | null {
  const number =
    typeof value === 'string' && value.length < 40 && value.trim() !== '' ? Number(value) : value
  return typeof number === 'number' && Number.isFinite(number) ? number : null
}
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const grade = (value: unknown, missing: number) =>
  clamp(Math.round(numberOf(value) ?? missing), 1, 5)
const tenth = (value: unknown, missing: number, max: number) =>
  Math.round(clamp(numberOf(value) ?? missing, 0, max) * 10) / 10
function money(value: unknown): number | null {
  const amount = numberOf(value)
  return amount === null ? null : clamp(Math.round(amount), 0, MAX_BRL)
}

function sourcesOf(value: unknown): AeroRadarFinding['sources'] {
  return listOf(value)
    .slice(0, 50)
    .map(fieldsOf)
    .flatMap(({ title, url }) => {
      const address = typeof url === 'string' ? url.trim() : ''
      return isRadarUrl(address) ? [{ title: radarLine(title, 120), url: address }] : []
    })
    .slice(0, MAX_SOURCES)
}

/** What a finding says, validated and clamped. */
export function aeroRadarFindingContent(item: Record<string, unknown>) {
  const [first, second] = [money(item.monthly_brl_low), money(item.monthly_brl_high)]
  const range = [first ?? second ?? 0, second ?? first ?? 0]
  const confidence = radarLine(item.confidence, 10).toLowerCase()
  return {
    summary: radarText(item.summary, AERO_RADAR_MAX_SUMMARY),
    sources: sourcesOf(item.sources),
    confidence: confidence === 'high' || confidence === 'medium' ? confidence : 'low',
    potential: radarLine(item.potential, AERO_RADAR_MAX_SHORT),
    effort: radarLine(item.effort, AERO_RADAR_MAX_SHORT),
    next_step: radarLine(item.next_step, AERO_RADAR_MAX_STEP),
    monthly_brl_low: Math.min(...range),
    monthly_brl_high: Math.max(...range),
    months_to_first_income: tenth(item.months_to_first_income, 12, 120),
    hours_per_week: tenth(item.hours_per_week, 0, 168),
    capital_brl: money(item.capital_brl) ?? 0,
    complexity: grade(item.complexity, 3),
    evidence_strength: first === null && second === null ? 0 : grade(item.evidence_strength, 1)
  } satisfies Partial<AeroRadarFinding>
}

/**
 * The model's findings, validated and clamped. One without a title, with a lens that is not wanted, or
 * that repeats a known title is dropped. `evidence_strength` stays 0 when no income figure was given.
 */
export function parseAeroRadarFindings(
  answer: unknown,
  rule: { oneOf: readonly string[] } | { always: string },
  knownTitles: readonly string[],
  identity: { parent: string; depth: number; origin: string; now: string; id: () => string }
): AeroRadarFinding[] {
  const max = 'always' in rule ? AERO_RADAR_MAX_DIG : AERO_RADAR_MAX_SCAN
  const seen = new Set(knownTitles.map((title) => title.trim().toLowerCase()))
  const found: AeroRadarFinding[] = []
  for (const item of listOf(fieldsOf(answer).findings).slice(0, 100).map(fieldsOf)) {
    const title = radarLine(item.title, AERO_RADAR_MAX_TITLE)
    const named = radarLine(item.lens, 40).toLowerCase()
    const lens =
      'always' in rule
        ? rule.always
        : AERO_RADAR_LENSES.find((known) => known === named && rule.oneOf.includes(known))
    if (found.length >= max || !title || lens === undefined || seen.has(title.toLowerCase())) {
      continue
    }
    seen.add(title.toLowerCase())
    found.push(
      newAeroRadarFinding({
        id: identity.id(),
        parent: identity.parent,
        depth: identity.depth,
        origin: identity.origin,
        created_at: identity.now,
        lens,
        title,
        ...aeroRadarFindingContent(item)
      })
    )
  }
  return found
}

const ROLE_WORDS: Record<string, (typeof AERO_RADAR_ROLES)[number]> = {
  investor: 'investor',
  operator: 'operator',
  market_skeptic: 'market_skeptic',
  market_sceptic: 'market_skeptic',
  skeptic: 'market_skeptic',
  ai_lead: 'ai_lead',
  ai_automation_lead: 'ai_lead',
  automation_lead: 'ai_lead',
  ai: 'ai_lead',
  ethics_legal: 'ethics_legal',
  ethics_and_legal: 'ethics_legal',
  ethics: 'ethics_legal',
  legal: 'ethics_legal'
}

/**
 * The board's review, or null without a usable verdict and scores. The ethics veto fails closed: a
 * legal risk of 4 or 5, a missing one, or no ethics advisor turns `dig` and `pilot` into `kill`.
 */
export function parseAeroRadarBoard(
  answer: unknown,
  now: string,
  childrenSeen: number
): AeroRadarBoard | null {
  const fields = fieldsOf(answer)
  const said = radarLine(fields.verdict, 20).toLowerCase()
  const verdict = AERO_RADAR_VERDICTS.find((known) => known === said)
  const scores = Fields.safeParse(fields.scores)
  if (!verdict || !scores.success) {
    return null
  }
  const takes = new Map<string, string>()
  for (const { role, take } of listOf(fields.advisors).slice(0, 20).map(fieldsOf)) {
    const words = radarLine(role, 60)
      .toLowerCase()
      .split(/[^a-z0-9]+/)
    const known = ROLE_WORDS[words.filter(Boolean).join('_')]
    const text = radarLine(take, MAX_TAKE)
    if (known && text && !takes.has(known)) {
      takes.set(known, text)
    }
  }
  const legal = takes.has('ethics_legal')
    ? grade(scores.data.legal_risk, LEGAL_RISK_UNKNOWN)
    : LEGAL_RISK_UNKNOWN
  return {
    at: now,
    verdict: legal >= 4 && (verdict === 'dig' || verdict === 'pilot') ? 'kill' : verdict,
    rationale: radarLine(fields.rationale, AERO_RADAR_MAX_SUMMARY),
    next_question: radarLine(fields.next_question, AERO_RADAR_MAX_STEP),
    scores: {
      autonomy: grade(scores.data.autonomy, 3),
      saturation: grade(scores.data.saturation, 3),
      user_effort: grade(scores.data.user_effort, 3),
      credential_barrier: grade(scores.data.credential_barrier, 3),
      legal_risk: legal,
      demand: grade(scores.data.demand, 3)
    },
    advisors: AERO_RADAR_ROLES.flatMap((role) => {
      const take = takes.get(role)
      return take ? [{ role, take }] : []
    }),
    children_seen: childrenSeen
  }
}

/** What the builder says about a pilot it wrote; null without a summary. */
export function parseAeroRadarPilot(
  answer: unknown
): Pick<AeroRadarPilot, 'summary' | 'how_to_run' | 'needs'> | null {
  const { summary, how_to_run: run, needs } = fieldsOf(answer)
  const said = radarText(summary, AERO_RADAR_MAX_SUMMARY)
  return said
    ? {
        summary: said,
        how_to_run: radarText(run, MAX_HOW_TO_RUN),
        needs: listOf(needs)
          .slice(0, MAX_NEEDS)
          .map((need) => radarLine(need, AERO_RADAR_MAX_SHORT))
          .filter(Boolean)
      }
    : null
}

function jsonObject(text: string): Record<string, unknown> | null {
  try {
    return Fields.safeParse(JSON.parse(text)).data ?? null
  } catch {
    return null
  }
}

export type AeroRadarReply =
  | { ok: true; answer: Record<string, unknown>; costUsd: number | null }
  | { ok: false; error: string; costUsd: number | null }

/** Reads what `claude -p --output-format json` printed: the structured answer, or JSON in its text. */
export function readAeroRadarReply(stdout: string): AeroRadarReply | null {
  const envelope = jsonObject(stdout.trim())
  if (!envelope) {
    return null
  }
  const cost = numberOf(envelope.total_cost_usd)
  const costUsd = cost !== null && cost > 0 ? cost : null
  const result = typeof envelope.result === 'string' ? envelope.result : ''
  if (envelope.is_error === true) {
    return { ok: false, error: radarLine(result, 300), costUsd }
  }
  const answer =
    Fields.safeParse(envelope.structured_output).data ??
    jsonObject(result.trim()) ??
    jsonObject(result.slice(result.indexOf('{'), result.lastIndexOf('}') + 1))
  return answer ? { ok: true, answer, costUsd } : { ok: false, error: '', costUsd }
}
