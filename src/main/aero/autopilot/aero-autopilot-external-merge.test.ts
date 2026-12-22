import { expect, test, vi } from 'vitest'
import type { AeroEvaluationPullRequest } from './aero-autopilot-evaluation-github'
import {
  aeroExternalMergeRefusal,
  mergeAeroExternalDelivery,
  type AeroExternalMergeGitHub,
  type AeroExternalMergeRequest
} from './aero-autopilot-external-merge'

const SHA = 'a'.repeat(40)
const MERGE_COMMIT = 'd'.repeat(40)
const URL = 'https://github.com/o/r/pull/7'
const BRANCH = 'autopilot/delivered'
const passing = [{ status: 'COMPLETED', conclusion: 'SUCCESS' }]

const pull = (extra: Partial<AeroEvaluationPullRequest> = {}): AeroEvaluationPullRequest => ({
  url: URL,
  state: 'OPEN',
  isDraft: false,
  headRefOid: SHA,
  headRefName: BRANCH,
  baseRefOid: 'e'.repeat(40),
  baseRefName: 'main',
  mergeable: 'MERGEABLE',
  mergeStateStatus: 'CLEAN',
  mergeCommit: null,
  statusCheckRollup: passing,
  ...extra
})
const request = (extra: Partial<AeroExternalMergeRequest> = {}): AeroExternalMergeRequest => ({
  number: '7',
  url: URL,
  branch: BRANCH,
  sha: SHA,
  baseBranch: 'main',
  strategy: 'squash',
  requireCi: true,
  requiredChecks: [],
  waiveCi: false,
  sleep: async () => {},
  ...extra
})

/** A fake GitHub: each `view` answers the next snapshot (the last one repeats); calls are logged. */
function fake(snapshots: AeroEvaluationPullRequest[], options: { mergeFails?: boolean } = {}) {
  const calls: string[] = []
  let at = 0
  const github: AeroExternalMergeGitHub = {
    view: async () => {
      calls.push('view')
      return snapshots[Math.min(at++, snapshots.length - 1)]
    },
    ready: async (_number, undo) => {
      calls.push(undo ? 'undraft' : 'ready')
    },
    run: async (number, strategy, sha) => {
      calls.push(`merge ${number} --${strategy} ${sha}`)
      if (options.mergeFails) {
        throw new Error('GitHub evaluation failed: boom')
      }
    }
  }
  return { github, calls }
}
const merged = (extra: Partial<AeroEvaluationPullRequest> = {}) =>
  pull({ state: 'MERGED', mergeCommit: { oid: MERGE_COMMIT }, ...extra })

test('a clean open PR is merged pinned to the verified commit with the policy strategy', async () => {
  const { github, calls } = fake([pull(), merged()])
  await expect(mergeAeroExternalDelivery(github, request())).resolves.toBe(MERGE_COMMIT)
  expect(calls).toEqual(['view', `merge 7 --squash ${SHA}`, 'view'])
})

test('a head that moved, another base, red CI or a conflict are refused before any change', async () => {
  const cases: [Partial<AeroEvaluationPullRequest>, string][] = [
    [{ headRefOid: 'f'.repeat(40) }, 'not the commit AeroFortress verified'],
    [{ baseRefName: 'develop' }, "targets 'develop'"],
    [{ statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'FAILURE' }] }, 'a check failed'],
    [{ statusCheckRollup: [] }, 'no completed passing proof'],
    [{ statusCheckRollup: [{ status: 'IN_PROGRESS' }] }, '1 of 1 checks are still running'],
    [
      {
        statusCheckRollup: [
          { status: 'COMPLETED', conclusion: 'SKIPPED' },
          { status: 'COMPLETED', conclusion: 'NEUTRAL' }
        ]
      },
      'no check has passed (every one was skipped)'
    ],
    [{ statusCheckRollup: [{ state: 'PENDING' }] }, 'still running'],
    [{ statusCheckRollup: [{ state: 'FAILURE' }] }, 'a check failed'],
    [{ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }, 'conflicts'],
    [{ mergeStateStatus: 'BLOCKED' }, 'rules block'],
    [{ mergeStateStatus: 'BEHIND' }, 'behind'],
    [{ mergeStateStatus: 'UNSTABLE' }, 'waiving CI with a comment'],
    [{ mergeStateStatus: 'UNKNOWN' }, 'not confirmed a clean'],
    [{ state: 'CLOSED' }, 'closed without being merged']
  ]
  for (const [extra, why] of cases) {
    const { github, calls } = fake([pull(extra)])
    await expect(mergeAeroExternalDelivery(github, request())).rejects.toThrow(why)
    expect(calls.filter((call) => call !== 'view')).toEqual([])
  }
})

test('a PR GitHub no longer attributes to the delivery is refused', async () => {
  await expect(
    mergeAeroExternalDelivery(fake([pull({ headRefName: 'other' })]).github, request())
  ).rejects.toThrow('no longer matches')
})

test('waiving CI skips the checks, and lets GitHub call a failing PR unstable', async () => {
  const failing = pull({
    statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'FAILURE' }],
    mergeStateStatus: 'UNSTABLE'
  })
  await expect(mergeAeroExternalDelivery(fake([failing]).github, request())).rejects.toThrow(
    'a check failed'
  )
  const { github } = fake([failing, merged()])
  await expect(mergeAeroExternalDelivery(github, request({ waiveCi: true }))).resolves.toBe(
    MERGE_COMMIT
  )
})

test('skipped checks beside a passing one are proof; skipped alone are not, unless waived', async () => {
  const mixed = pull({
    statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SKIPPED' }, { state: 'SUCCESS' }]
  })
  await expect(mergeAeroExternalDelivery(fake([mixed, merged()]).github, request())).resolves.toBe(
    MERGE_COMMIT
  )
  const skipped = pull({ statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SKIPPED' }] })
  await expect(
    mergeAeroExternalDelivery(fake([skipped, merged()]).github, request({ waiveCi: true }))
  ).resolves.toBe(MERGE_COMMIT)
})

test('the not-clean hint is only said while CI is not waived', () => {
  const unstable = pull({ mergeStateStatus: 'UNSTABLE' })
  const rule = {
    sha: SHA,
    baseBranch: 'main',
    requireCi: false,
    requiredChecks: [],
    waiveCi: false
  }
  expect(aeroExternalMergeRefusal(unstable, rule, 'ready')).toContain('waiving CI with a comment')
  expect(aeroExternalMergeRefusal(unstable, { ...rule, waiveCi: true }, 'ready')).toBeUndefined()
})

test('a policy that does not require CI needs no checks', async () => {
  const { github } = fake([pull({ statusCheckRollup: [] }), merged()])
  await expect(mergeAeroExternalDelivery(github, request({ requireCi: false }))).resolves.toBe(
    MERGE_COMMIT
  )
})

test('a draft is prechecked, taken out of draft, re-read and merged', async () => {
  const draft = pull({ isDraft: true, mergeable: 'UNKNOWN', mergeStateStatus: 'DRAFT' })
  const { github, calls } = fake([draft, pull(), merged()])
  await expect(mergeAeroExternalDelivery(github, request())).resolves.toBe(MERGE_COMMIT)
  expect(calls).toEqual(['view', 'ready', 'view', `merge 7 --squash ${SHA}`, 'view'])
})

test('a draft that already fails the prechecks is left exactly as it is', async () => {
  const draft = pull({ isDraft: true, mergeStateStatus: 'DRAFT', headRefOid: 'f'.repeat(40) })
  const { github, calls } = fake([draft])
  await expect(mergeAeroExternalDelivery(github, request())).rejects.toThrow('not the commit')
  expect(calls).toEqual(['view'])
  const red = pull({ isDraft: true, mergeStateStatus: 'DRAFT', statusCheckRollup: [] })
  const second = fake([red])
  await expect(mergeAeroExternalDelivery(second.github, request())).rejects.toThrow('CI')
  expect(second.calls).toEqual(['view'])
})

test('a draft that GitHub then calls blocked is put back as a draft', async () => {
  const draft = pull({ isDraft: true, mergeable: 'UNKNOWN', mergeStateStatus: 'DRAFT' })
  const { github, calls } = fake([draft, pull({ mergeStateStatus: 'BLOCKED' })])
  await expect(mergeAeroExternalDelivery(github, request())).rejects.toThrow(
    /rules block the merge.*put back as a draft/
  )
  expect(calls).toEqual(['view', 'ready', 'view', 'view', 'undraft'])
})

test('a failed merge call puts a PR this Merge took out of draft back, and says what gh said', async () => {
  const draft = pull({ isDraft: true, mergeable: 'UNKNOWN', mergeStateStatus: 'DRAFT' })
  const { github, calls } = fake([draft, pull()], { mergeFails: true })
  await expect(mergeAeroExternalDelivery(github, request())).rejects.toThrow(
    /boom.*put back as a draft/
  )
  expect(calls.at(-1)).toBe('undraft')
})

test('a PR that was not a draft is never put back', async () => {
  const { github, calls } = fake([pull()], { mergeFails: true })
  await expect(mergeAeroExternalDelivery(github, request())).rejects.toThrow('boom')
  expect(calls).not.toContain('undraft')
})

test('a merge that went through is never reported as failed, whatever gh said', async () => {
  const { github } = fake([pull(), merged()], { mergeFails: true })
  await expect(mergeAeroExternalDelivery(github, request())).resolves.toBe(MERGE_COMMIT)
})

test('a result that cannot be read back is not a draft put back', async () => {
  const draft = pull({ isDraft: true, mergeable: 'UNKNOWN', mergeStateStatus: 'DRAFT' })
  const snapshots = [draft, pull()]
  let reads = 0
  const { github, calls } = fake(snapshots)
  const view = github.view
  github.view = async (number) => {
    reads++
    if (reads > 2) {
      throw new Error('offline')
    }
    return view(number)
  }
  await expect(mergeAeroExternalDelivery(github, request())).rejects.toThrow('read back')
  expect(calls).not.toContain('undraft')
})

test('a PR merged at another commit, or another head after the call, is refused', async () => {
  await expect(
    mergeAeroExternalDelivery(fake([merged({ headRefOid: 'f'.repeat(40) })]).github, request())
  ).rejects.toThrow('not at the commit')
  const { github } = fake([pull(), pull({ headRefOid: 'f'.repeat(40) })])
  await expect(mergeAeroExternalDelivery(github, request())).rejects.toThrow('head is now')
})

test('a PR already merged at the verified commit is recorded, not merged again', async () => {
  const { github, calls } = fake([merged()])
  await expect(mergeAeroExternalDelivery(github, request())).resolves.toBe(MERGE_COMMIT)
  expect(calls).toEqual(['view'])
})

test('an UNKNOWN mergeability is polled a few times, then refused', async () => {
  const sleep = vi.fn(async () => {})
  const unknown = pull({ mergeable: 'UNKNOWN' })
  await expect(
    mergeAeroExternalDelivery(fake([unknown]).github, request({ sleep }))
  ).rejects.toThrow('not confirmed that the pull request is mergeable')
  expect(sleep).toHaveBeenCalledTimes(4)
  const settles = fake([unknown, pull(), merged()])
  await expect(mergeAeroExternalDelivery(settles.github, request({ sleep }))).resolves.toBe(
    MERGE_COMMIT
  )
})

test('the refusal rule is pure: HAS_HOOKS is accepted and the draft check skips mergeability', () => {
  const rule = { sha: SHA, baseBranch: 'main', requireCi: true, requiredChecks: [], waiveCi: false }
  expect(
    aeroExternalMergeRefusal(pull({ mergeStateStatus: 'HAS_HOOKS' }), rule, 'ready')
  ).toBeUndefined()
  const draft = pull({ isDraft: true, mergeable: 'UNKNOWN', mergeStateStatus: 'DRAFT' })
  expect(aeroExternalMergeRefusal(draft, rule, 'draft')).toBeUndefined()
  expect(aeroExternalMergeRefusal(draft, rule, 'ready')).toContain('draft')
})
