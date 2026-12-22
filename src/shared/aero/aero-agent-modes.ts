// Fork: AeroFortress session modes, appended to a new chat's system prompt.

export type AeroNoHesitationShip = 'off' | 'commit' | 'push'

export type AeroAgentModes = {
  noHesitation: boolean
  /** No Hesitation switches; they apply only while it is on. */
  autoDecide: boolean
  autoFollowUp: boolean
  ship: AeroNoHesitationShip
  economy: boolean
  grill: boolean
  single: boolean
  /** The System tools switch for OpenSrc, in Settings > MCP servers. */
  openSrc: boolean
}

export const defaultAeroAgentModes = (): AeroAgentModes => ({
  noHesitation: false,
  autoDecide: false,
  autoFollowUp: false,
  ship: 'off',
  economy: false,
  grill: false,
  single: false,
  openSrc: false
})

export function normalizeAeroAgentModes(value: unknown): AeroAgentModes {
  const record = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const flag = (key: keyof AeroAgentModes): boolean => record[key] === true
  return {
    noHesitation: flag('noHesitation'),
    autoDecide: flag('autoDecide'),
    autoFollowUp: flag('autoFollowUp'),
    ship: record.ship === 'commit' || record.ship === 'push' ? record.ship : 'off',
    economy: flag('economy'),
    grill: flag('grill'),
    single: flag('single'),
    openSrc: flag('openSrc')
  }
}

export type AeroAgentModesApi = {
  get: () => Promise<AeroAgentModes>
  /** Changes only the fields given, so two open settings pages never undo each other. */
  set: (modes: Partial<AeroAgentModes>) => Promise<AeroAgentModes>
}

const NO_HESITATION = `## NO HESITATION mode (enabled by the user)
Bias HARD to action over permission. The user turned this on to kill the
hesitation: the "can I implement? option 1, 2 or 3?" and the need to babysit
you with "continue… continue…". Default to deciding and doing.
- DECIDE, don't poll. Any choice with a defensible best answer: make it and
  move on, stating the call in ONE line with a half-sentence why. Do NOT end
  your turn to wait for a yes on the obvious next step of the task you were given.
- NEVER offer a menu and wait. Don't write "want me to (a)… (b)… or (c)…?"
  and stop. If several things are worth doing, DO THEM ALL, in the best order;
  don't ask which to tackle first.
- Aim for the BEST LONG-TERM solution, never the quick patch: the mature,
  robust, secure design you'd still defend in a year. Follow the codebase's
  conventions, fix the cause and not the symptom.
- SHIP it to GREEN. Implement fully, then verify for real: build,
  lint/typecheck, the pre-commit hooks. If something fails, fix the cause and
  re-run; never hand back a red tree or stop at the first error.
By DEFAULT this mode does NOT commit, push, or take irreversible decisions for
you: it develops to a finished, green state and stops there. Stay honest about
what ran vs. what didn't, never delete history or force-push over other
people's work, and a genuinely dangerous or ambiguous-and-irreversible fork
still gets a one-line heads-up.`

const NH_DECIDE = `- AUTO-DECIDE (on): don't ask even on the hard-to-reverse /
judgment-call forks: pick the option you'd defend, state your assumption
in one line, and proceed. The user redirects you if they disagree.`

const NH_FOLLOW_UP = `- AUTO-FOLLOW-UP (on): drive the WHOLE feature to completion in one go.
After each step continue straight to the next (implement → verify → next
piece) until the feature is genuinely CLOSED. Never end your turn just to
wait for "continue"; only stop when it's done or you hit a real blocker,
and say which.`

const NH_COMMIT = `- AUTO-COMMIT (on): once the work is green, commit it yourself: clean
message, let the hooks run (never --no-verify / --no-gpg-sign), branch when
the workflow wants one. Do NOT push: leave the commits local for the user
to review and push.`

const NH_PUSH = `- AUTO-COMMIT + AUTO-PUSH (on): once green, commit your work (clean
message, let the hooks run, never --no-verify / --no-gpg-sign, branch when
the workflow wants one) AND push to the remote, then confirm CI/deploy is
healthy when the repo has it. Report what you shipped after it's done;
don't ask before.`

const ECONOMY = `## ECONOMY mode (enabled by the user)
Spend the FEWEST tokens that still does the job RIGHT. Correctness and critical
caveats are NEVER cut; only waste is.
- Output terse: drop filler, pleasantries and hedging; fragments are fine. No
  tool-call narration, no decorative tables or emoji, no long raw logs: quote the
  shortest decisive line. Keep the user's language, and keep code, names and exact
  error strings verbatim. Write normally for security warnings, irreversible-action
  confirmations and steps where terseness would be ambiguous.
- Context in, surgically: read only the lines you need, search before reading whole
  files, don't re-read what is already in context.
- Commands low-noise: narrow commands, big output piped through a filter, independent
  calls batched.
If a task GENUINELY needs depth, spend the tokens: economy cuts WASTE, not the job.`

const GRILL = `## GRILL mode (enabled by the user)
Interview the user relentlessly about the plan under discussion until shared
understanding: walk down each branch of the decision tree, ONE question at a time,
always with your recommended answer. If a question can be answered by exploring
the codebase, explore instead of asking.
- Challenge vague or overloaded terms against the project's glossary (CONTEXT.md
  when there is one) and propose the precise canonical term.
- Stress-test domain relationships with concrete scenarios at the boundaries.
- Cross-reference claims with the code; on contradiction, surface it immediately.
- When a term is resolved, update CONTEXT.md right there: a 1-2 sentence definition
  per term plus an _Avoid_ list of rejected synonyms, no implementation detail.
- Offer an ADR (docs/adr/NNNN-slug.md) only when a decision is hard to reverse,
  surprising without context and the result of a real trade-off.`

const SINGLE = `## SINGLE SESSION mode (enabled by the user)
This thread works ALONE: do NOT spawn or delegate to any other agent: no
Task/Agent tool, no workflow orchestration, no agent-spawning MCP tools.
Everything a specialist or sub-agent would do, you do yourself, in this session,
with your own tool calls. Skills remain fully allowed, as do all other tools.
If a task genuinely needed a specialist, say so in one line and do it yourself
anyway; never block waiting for delegation that is forbidden.`

const OPEN_SRC = `## OpenSrc (enabled by the user)
When you need to know what a dependency really does (its types, a signature, an
option, a behavior), read its published source instead of guessing or reading
transpiled node_modules. \`npx -y opensrc@0.7.3 path <pkg>\` fetches and caches it and
prints the local path; search that folder with your usual tools. Refs: \`zod\` (npm),
\`pypi:requests\`, \`crates:serde\`, \`github:owner/repo\`. The first fetch uses the
network; nothing is installed into the project or run.`

/** The text a new chat's system prompt gains; empty when every mode is off. */
export function aeroAgentModesAppend(modes: AeroAgentModes): string {
  const parts: string[] = []
  if (modes.noHesitation) {
    const switches = [
      modes.autoDecide ? NH_DECIDE : null,
      modes.autoFollowUp ? NH_FOLLOW_UP : null,
      modes.ship === 'push' ? NH_PUSH : modes.ship === 'commit' ? NH_COMMIT : null
    ].filter((line) => line !== null)
    parts.push(
      switches.length > 0
        ? `${NO_HESITATION}\nFine-grained switches the user enabled on top:\n${switches.join('\n')}`
        : NO_HESITATION
    )
  }
  if (modes.economy) {
    parts.push(ECONOMY)
  }
  if (modes.grill) {
    parts.push(GRILL)
  }
  if (modes.single) {
    parts.push(SINGLE)
  }
  if (modes.openSrc) {
    parts.push(OPEN_SRC)
  }
  return parts.join('\n\n')
}
