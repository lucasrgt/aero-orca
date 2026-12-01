import { tokenizeAeroText } from '../../shared/aero/aero-bm25-search'
import { aeroAutoJudgedLevel } from '../../shared/aero/aero-auto-effort'

/** Opens every judge prompt, so AI Vault hides judge runs like chat naming and dictation. */
export const AERO_EFFORT_JUDGE_PROMPT_OPENING =
  "Set the reasoning effort for a coding agent's turn."
/** The judge only needs the gist; long requests are cut to their head. */
export const AERO_EFFORT_JUDGE_INPUT_CHARS = 3000

const ACKS: ReadonlySet<string> = new Set([
  'ok',
  'okay',
  'yes',
  'yep',
  'sure',
  'go',
  'go ahead',
  'go on',
  'do it',
  'continue',
  'proceed',
  'next',
  'thanks',
  'thank you',
  'thx',
  'lgtm',
  'sounds good',
  'perfect',
  'great',
  'nice',
  'sim',
  'pode',
  'pode ir',
  'pode seguir',
  'pode fazer',
  'vai',
  'vai la',
  'manda',
  'manda ver',
  'manda bala',
  'segue',
  'siga',
  'continua',
  'continue ai',
  'prossiga',
  'faz',
  'faca',
  'faz ai',
  'isso',
  'isso ai',
  'isso mesmo',
  'beleza',
  'blz',
  'show',
  'perfeito',
  'otimo',
  'valeu',
  'obrigado',
  'obrigada',
  'fechado',
  'bora',
  'certo',
  'ok pode ir',
  'ok vai',
  'ok pode',
  'ok segue',
  'sim pode',
  'sim vai'
])

/** Only continues earlier work: the judge would rate the words, not the task they approve. */
export function isAeroEffortFollowUp(text: string): boolean {
  const words = tokenizeAeroText(text).join(' ')
  // "k", "1", an emoji; three letters can already be a request ("bug", "why").
  return [...words].length <= 2 || ACKS.has(words)
}

export function aeroEffortJudgePrompt(text: string, previous: string | undefined): string {
  const chars = [...text]
  const head = chars.slice(0, AERO_EFFORT_JUDGE_INPUT_CHARS).join('')
  const cut = chars.length > AERO_EFFORT_JUDGE_INPUT_CHARS ? '\n[…truncated]' : ''
  return [
    AERO_EFFORT_JUDGE_PROMPT_OPENING,
    "Read the user's message and answer with the LOWEST level that still gets it done right.",
    'Cost grows steeply: low ≈0.5×, medium ≈0.6×, high 1×, xhigh ≈1.7×.',
    '- low: greetings, small talk, status questions, quick factual lookups, trivial mechanical',
    'edits (rename, typo, bump a value), running a known command.',
    '- medium: routine work in known code: a focused fix, a small feature, explaining code, a',
    'single-file change, a straightforward question about the project.',
    '- high: multi-file changes, debugging an unclear cause, design or review work, non-trivial',
    'refactors, anything ambiguous or risky.',
    '- xhigh: deep architecture, hard concurrency/security/data-loss bugs, large multi-step plans',
    'or migrations, tricky algorithms, or a problem previous attempts failed to solve.',
    `If the message only continues earlier work, keep the previous level (${previous ?? 'none'}).`,
    'Reply with exactly one word: low, medium, high or xhigh.',
    '',
    `<message>\n${head}${cut}\n</message>`
  ].join('\n')
}

/** One bare level word (quotes, backticks and a final period tolerated); anything else is invalid. */
export function parseAeroEffortJudgeAnswer(raw: string) {
  const word = raw
    .trim()
    .toLowerCase()
    .replace(/^[`'"*\s]+|[`'".*\s]+$/g, '')
  return aeroAutoJudgedLevel(word)
}
