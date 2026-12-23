import { visibleAeroText } from '../aero-facts'

/** GitHub's own limits. */
const TITLE_MAX = 256
const BODY_MAX = 65_536
const REFERENCE = /\baero-card-[0-9a-f]{20}\b/
const MARKER = /^\s*\[src: gh\/([\w.-]+\/[\w.-]+)#(\d+)\]/i

/** Exactly what one click publishes; `digest` names it, so nothing else can be published instead. */
export type AeroIssueDraft = {
  repository: string
  title: string
  body: string
  digest: string
  /** The text holds a known credential format, so it is refused. */
  secret: boolean
}

export type AeroCreatedIssue = {
  repository: string
  number: number
  url: string
  /** An earlier try had created it, so only the card was completed. */
  existed: boolean
}

export type AeroCardIssueArgs = { path: string; board: string; card: string }

const issueUrl = (repository: string, number: number) =>
  `https://github.com/${repository}/issues/${number}`

/** The GitHub issue a card starts with, as AeroFortress and Aero Orca mark it. */
export function aeroCardIssue(
  desc: string
): { repository: string; number: number; url: string } | undefined {
  const [, repository, digits] = MARKER.exec(desc) ?? []
  const number = Number(digits)
  return repository && Number.isSafeInteger(number)
    ? { repository, number, url: issueUrl(repository, number) }
    : undefined
}

/** autopilot_eval.rs `has_gh_marker`, and a suggestion that came from an issue. */
export const hasAeroCardIssue = (card: { desc: string; source: string }): boolean =>
  card.desc.toLowerCase().includes('[src: gh/') || card.source.startsWith('gh:')

/** An issue made from a card, also when its card lost the marker or is gone. */
export const isAeroFiledIssue = (body: string): boolean => REFERENCE.test(body)

/** autopilot_eval.rs `issue_body`. Hidden characters become visible, so what is shown is what is sent. */
export function aeroIssueText(
  card: { title: string; desc: string },
  reference: string
): { title: string; body: string } {
  const title = visibleAeroText(card.title.replace(/\s+/g, ' ').trim())
  const desc = visibleAeroText(card.desc.replace(/\r\n?/g, '\n').trim())
  const body = `${desc ? `${desc}\n\n` : ''}---\nCreated from an Aero Orca card (${reference}).`
  if (!title) {
    throw new Error('Give the card a title before creating an issue from it')
  }
  if ([...title].length > TITLE_MAX || [...body].length > BODY_MAX) {
    throw new Error('The card is too long for a GitHub issue; shorten its title or description')
  }
  return { title, body }
}

/** The number of the issue in the address `gh issue create` prints last, or undefined. */
export function aeroCreatedIssueNumber(output: string): number | undefined {
  const [, digits] = /\/issues\/(\d+)$/.exec(output.trim()) ?? []
  return digits === undefined ? undefined : Number(digits)
}
