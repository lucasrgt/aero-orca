import { expect, test } from 'vitest'
import {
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
})
