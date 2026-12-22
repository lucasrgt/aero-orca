import { expect, test } from 'vitest'
import {
  aeroEvaluationChangesRequested,
  AeroMergeNotReadyError,
  assertAeroEvaluationPullRequest,
  type AeroEvaluationPullRequest
} from './aero-autopilot-evaluation-github'

test('merge requires the exact host head and base plus CI or an explicit waiver', () => {
  const receipt = {
    pr: 'https://github.com/fixture/project/pull/1',
    branch: 'autopilot/card-aabbccdd',
    base_sha: 'a'.repeat(40),
    base_branch: 'main',
    verification: { verified_sha: 'b'.repeat(40) }
  }
  const pr: AeroEvaluationPullRequest = {
    url: receipt.pr,
    state: 'OPEN',
    isDraft: true,
    headRefOid: 'b'.repeat(40),
    headRefName: receipt.branch,
    baseRefOid: 'a'.repeat(40),
    baseRefName: 'main',
    mergeable: 'MERGEABLE',
    mergeStateStatus: 'CLEAN',
    mergeCommit: null,
    statusCheckRollup: []
  }
  expect(() => assertAeroEvaluationPullRequest(pr, receipt, true, false)).toThrow('CI')
  expect(() => assertAeroEvaluationPullRequest(pr, receipt, true, true)).not.toThrow()
  expect(() =>
    assertAeroEvaluationPullRequest({ ...pr, headRefOid: 'c'.repeat(40) }, receipt, true, true)
  ).toThrow('no longer matches')
  expect(() =>
    assertAeroEvaluationPullRequest({ ...pr, baseRefOid: 'c'.repeat(40) }, receipt, true, true)
  ).toThrow('base changed')
  expect(() =>
    assertAeroEvaluationPullRequest(
      { ...pr, isDraft: false, mergeStateStatus: 'BLOCKED' },
      receipt,
      true,
      true
    )
  ).toThrow('clean, mergeable')
  expect(() =>
    assertAeroEvaluationPullRequest(
      { ...pr, statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'FAILURE' }] },
      receipt,
      true,
      false
    )
  ).toThrow('CI')
  expect(() =>
    assertAeroEvaluationPullRequest(
      { ...pr, statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }] },
      receipt,
      true,
      false
    )
  ).not.toThrow()
  // A skipped check ran nothing, so it proves nothing on its own.
  expect(() =>
    assertAeroEvaluationPullRequest(
      { ...pr, statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SKIPPED' }] },
      receipt,
      true,
      false
    )
  ).toThrow('CI')
  // Undecided is its own error: it waits, and is not a refusal.
  expect(() =>
    assertAeroEvaluationPullRequest(
      { ...pr, isDraft: false, mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' },
      receipt,
      true,
      true
    )
  ).toThrow(AeroMergeNotReadyError)
  const review = (login: string, state: string) => ({ author: { login }, state })
  const requested = (...reviews: ReturnType<typeof review>[]) =>
    aeroEvaluationChangesRequested({ ...pr, reviews })
  expect(requested(review('a', 'CHANGES_REQUESTED'), review('a', 'COMMENTED'))).toBe(true)
  expect(requested(review('a', 'CHANGES_REQUESTED'), review('b', 'APPROVED'))).toBe(true)
  expect(requested(review('a', 'CHANGES_REQUESTED'), review('a', 'APPROVED'))).toBe(false)
  expect(requested()).toBe(false)
})
