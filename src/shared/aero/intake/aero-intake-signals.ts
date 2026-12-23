import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { visibleAeroText } from '../aero-facts'
import { aeroIssueReference } from './aero-card-issue'
import { trimLikeRust } from '../aero-kanban-text-hash'

const MAX_ISSUE_SIGNALS = 15
const MAX_FOLLOWUP_SIGNALS = 20
const MAX_TODO_SIGNALS = 40
const MAX_GREP_LINES = 200
const LAYOUT_LINES = 40
const LOG_LINES = 25
export const AERO_REPO_SIGNAL = 'repo'

/** Something the host found in a project. Its text is untrusted; only `id` and `marker` are the host's own. */
export type AeroIntakeSignal = {
  id: string
  origin: string
  text: string
  /** The GitHub issue it is, in the form AeroFortress writes on a card. */
  marker?: string
}

export function clipAeroText(text: string, max: number): string {
  const characters = [...text]
  return characters.length <= max ? text : `${characters.slice(0, max).join('')}…`
}

/** autopilot_suggest.rs `short_hash`: FNV-1a 64 of the trimmed lower-case text, its low 32 bits in hex. */
export function aeroSignalHash(text: string): string {
  let hash = 0xcbf29ce484222325n
  for (const byte of new TextEncoder().encode(trimLikeRust(text).toLowerCase())) {
    hash = ((hash ^ BigInt(byte)) * 0x100000001b3n) & 0xffffffffffffffffn
  }
  return (hash & 0xffffffffn).toString(16).padStart(8, '0')
}

/** autopilot.rs `source_marker`. */
export function aeroIssueMarker(repository: string, number: number): string {
  return `[src: gh/${repository.toLowerCase()}#${number}]`
}

/** Names the repository too: after `origin` changes, #7 is another issue. */
export const aeroIssueSource = (repository: string, number: number) =>
  `gh:${repository.toLowerCase()}#${number}`

/** `gh` prints a GitHub App as `app/name`; a policy and GitHub itself write `name[bot]`. */
const loginOf = (login: string) => login.trim().replace(/^app\/(.+)$/i, '$1[bot]')

const Issue = lazyZodSchema(() =>
  z.object({
    number: z.number().int().positive(),
    title: z.string(),
    body: z.string().nullish(),
    labels: z.array(z.object({ name: z.string() })),
    author: z.object({ login: z.string() }).nullish()
  })
)
export type AeroGitHubIssue = {
  number: number
  title: string
  body: string
  /** Built from the repository that was asked, never taken from the answer. */
  url: string
  labels: string[]
  /** The login GitHub reports for the author; empty for a deleted account. */
  author: string
}

/** What `gh issue list` returned. An entry of another shape is left out; anything but a list throws. */
export function parseAeroGitHubIssues(repository: string, json: string): AeroGitHubIssue[] {
  return z
    .array(z.unknown())
    .parse(JSON.parse(json))
    .flatMap((entry) => {
      const issue = Issue.safeParse(entry)
      return issue.success
        ? [
            {
              number: issue.data.number,
              title: issue.data.title.trim(),
              body: (issue.data.body ?? '').trim(),
              url: `https://github.com/${repository}/issues/${issue.data.number}`,
              labels: issue.data.labels.map((label) => label.name),
              author: loginOf(issue.data.author?.login ?? '')
            }
          ]
        : []
    })
}

export const aeroTrustedAuthors = (repository: string, trusted: readonly string[]): string[] => [
  ...new Set([repository.split('/')[0], ...trusted].map((login) => loginOf(login).toLowerCase()))
]

/** autopilot.rs `author_trusted`: the owner of the repository, or a login its policy names. */
export function isAeroTrustedAuthor(
  login: string,
  repository: string,
  trusted: readonly string[]
): boolean {
  const author = loginOf(login).toLowerCase()
  return author !== '' && aeroTrustedAuthors(repository, trusted).includes(author)
}

export const hasAeroIssueLabel = (issue: AeroGitHubIssue, label: string) =>
  label.trim() !== '' &&
  issue.labels.some((name) => name.toLowerCase() === label.trim().toLowerCase())

/** Open issues worth suggesting: from trusted authors, without the label that imports them as cards. */
export function aeroIssueSignals(
  repository: string,
  issues: readonly AeroGitHubIssue[],
  policy: { trusted_authors: readonly string[]; github_label: string }
): AeroIntakeSignal[] {
  return issues
    .filter(
      (issue) =>
        isAeroTrustedAuthor(issue.author, repository, policy.trusted_authors) &&
        !hasAeroIssueLabel(issue, policy.github_label) &&
        !aeroIssueReference(issue.body)
    )
    .slice(0, MAX_ISSUE_SIGNALS)
    .map((issue) => ({
      id: aeroIssueSource(repository, issue.number),
      origin: issue.url,
      text: `issue #${issue.number}: ${issue.title}\n${clipAeroText(issue.body, 500)}`,
      marker: aeroIssueMarker(repository, issue.number)
    }))
}

const unique = (signals: readonly AeroIntakeSignal[], max: number) =>
  [...new Map(signals.map((signal) => [signal.id, signal])).values()].slice(0, max)

/** What earlier runs left for later on their cards; an agent wrote it. */
export function aeroFollowupSignals(
  cards: readonly { title: string; followups: readonly string[] }[]
): AeroIntakeSignal[] {
  return unique(
    cards.flatMap(({ title, followups }) =>
      followups
        .map((text) => text.trim())
        .filter(Boolean)
        .map((text) => ({
          id: `followup:${aeroSignalHash(text)}`,
          origin: `a follow-up of the run on «${title.trim()}»`,
          text: clipAeroText(text, 400)
        }))
    ),
    MAX_FOLLOWUP_SIGNALS
  )
}

const IGNORED =
  /(?:^|\/)(?:[^/]*\.lock|package-lock\.json|[^/]*\.min\.js)$|^\.(?:aerofortress|nya)\//

/** `git grep -n` output. The key is the path and the text, so a line that only moved is not new. */
export function aeroTodoSignals(grepOutput: string): AeroIntakeSignal[] {
  const found = grepOutput
    .split('\n')
    .flatMap((line) => {
      const [, path, number, text] = /^([^:]+):(\d+):(.*)$/.exec(line.replace(/\r$/, '')) ?? []
      return path && !IGNORED.test(path) && /TODO|FIXME/.test(text) ? [{ path, number, text }] : []
    })
    .slice(0, MAX_GREP_LINES)
    .map(({ path, number, text }) => ({
      id: `todo:${aeroSignalHash(`${path}\n${text.trim()}`)}`,
      origin: `${path}:${number}`,
      text: clipAeroText(text.trim(), 200)
    }))
  return unique(found, MAX_TODO_SIGNALS)
}

/** `git ls-files` as its top-level entries, the largest first. */
export function aeroLayoutSummary(files: string): string {
  const counts = new Map<string, number>()
  for (const file of files.split('\n').map((line) => line.trim())) {
    if (file) {
      const slash = file.indexOf('/')
      const top = slash === -1 ? file : file.slice(0, slash + 1)
      counts.set(top, (counts.get(top) ?? 0) + 1)
    }
  }
  const rows = [...counts].toSorted(([a, x], [b, y]) => y - x || (a < b ? -1 : 1))
  return [
    ...rows
      .slice(0, LAYOUT_LINES)
      .map(([path, count]) => (path.endsWith('/') ? `${path} (${count} files)` : path)),
    ...(rows.length > LAYOUT_LINES ? [`(+${rows.length - LAYOUT_LINES} more entries)`] : [])
  ].join('\n')
}

/** The repository itself as one signal, or none when there is nothing to read. */
export function aeroOverviewSignal(input: {
  readme: string
  manifest?: { name: string; text: string }
  log: string
  files: string
}): AeroIntakeSignal[] {
  const part = (title: string, text: string, max: number) =>
    text.trim() ? [`${title}:\n${clipAeroText(text.trim(), max)}`] : []
  const log = input.log.split('\n').filter((line) => line.trim())
  const parts = [
    ...part('README', input.readme, 2500),
    ...(input.manifest ? part(input.manifest.name, input.manifest.text, 1200) : []),
    ...part('Recent commits', log.slice(0, LOG_LINES).join('\n'), 4000),
    ...part('Files', aeroLayoutSummary(input.files), 4000)
  ]
  return parts.length === 0
    ? []
    : [
        {
          id: AERO_REPO_SIGNAL,
          origin: 'an overview of the repository (README, manifest, recent commits, file layout)',
          text: parts.join('\n\n')
        }
      ]
}

/** Untrusted text inside a fenced prompt: it cannot close the fence, hide characters, or name a file with `@` for the CLI to attach. */
export const fenceAeroText = (text: string) =>
  visibleAeroText(text).replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('@', '&#64;')
