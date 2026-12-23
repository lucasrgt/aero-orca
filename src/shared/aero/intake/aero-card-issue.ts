import { visibleAeroText } from '../aero-facts'

/** GitHub's own limits. */
const TITLE_MAX = 256
const BODY_MAX = 65_536
/** The line this app ends an issue with. Anywhere else in a text it is only somebody's words. */
const footerOf = (reference: string) => `Created from an Aero Orca card (${reference}).`
const FOOTER_LINE = /^[ \t]*Created from an Aero Orca card \(aero-card-[0-9a-f]{20}\)\.[ \t]*$/gm
const FOOTER_END =
  /(?:^|\n)---\r?\nCreated from an Aero Orca card \((aero-card-[0-9a-f]{20})\)\.\s*$/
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

/** The card an issue was made from, also when that card lost its marker or is gone. */
export const aeroIssueReference = (body: string): string | undefined => FOOTER_END.exec(body)?.[1]

/**
 * GitHub notifies whoever an `@name` names, so a space goes between the two, wherever it stands: what
 * GitHub takes for code cannot be told for sure here, and there a space can still be read. An
 * address like a@b.c names nobody. GitHub also reads the sign and the name written as entities, and
 * inside HTML the number form even without its `;`.
 */
const withoutMentions = (text: string): string =>
  text
    .replace(/&(?:#0*64(?!\d);?|#x0*40(?![0-9a-f]);?|commat;)/gi, '@')
    .replace(/(?<![A-Za-z0-9])@(?=[A-Za-z0-9&])/g, '@ ')

/**
 * autopilot_eval.rs `issue_body`. Hidden characters become visible, nobody is mentioned and a footer the
 * card brings is taken out, all before the owner reads it: what is shown is what is sent.
 */
export function aeroIssueText(
  card: { title: string; desc: string },
  reference: string
): { title: string; body: string } {
  const publish = (text: string) => withoutMentions(visibleAeroText(text)).trim()
  const title = publish(card.title.replace(/\s+/g, ' '))
  const desc = publish(card.desc.replace(/\r\n?/g, '\n').replace(FOOTER_LINE, ''))
  const body = `${desc ? `${desc}\n\n` : ''}---\n${footerOf(reference)}`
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
