import { afterEach, expect, it } from 'vitest'
import {
  readAeroDirectCreates,
  requestAeroDirectCreate,
  settleAeroDirectCreate
} from './aero-direct-create-queue'
import { aeroDirectTargetIsKnown } from './aero-direct-create-target'

afterEach(() => {
  for (const { id } of readAeroDirectCreates()) {
    settleAeroDirectCreate(id)
  }
})

it('makes one workspace per press, however fast the first one settles', () => {
  requestAeroDirectCreate({ initialRepoId: 'a' }, null, 10_000)
  requestAeroDirectCreate({ initialRepoId: 'a' }, null, 15_000)
  requestAeroDirectCreate({ initialRepoId: 'b' }, null, 15_100)
  expect(readAeroDirectCreates().map(({ data }) => data.initialRepoId)).toEqual(['a', 'b'])

  settleAeroDirectCreate(readAeroDirectCreates()[1].id)
  requestAeroDirectCreate({ initialRepoId: 'b' }, null, 15_300)
  expect(readAeroDirectCreates()).toHaveLength(1)
  requestAeroDirectCreate({ initialRepoId: 'b' }, null, 16_000)
  expect(readAeroDirectCreates()).toHaveLength(2)
})

it('keeps the project that was open at the press', () => {
  requestAeroDirectCreate({}, 'a', 30_000)
  requestAeroDirectCreate({}, 'b', 30_100)
  expect(readAeroDirectCreates().map(({ data }) => data.initialRepoId)).toEqual(['a', 'b'])
})

it('refuses a project the user is not in and did not click', () => {
  const setups = [
    { repoId: 'a', projectId: 'A' },
    { repoId: 'a-remote', projectId: 'A' },
    { repoId: 'b', projectId: 'B' }
  ]
  const picked = (repoId: string, projectId: string) => ({
    repoId,
    projectId,
    folderTarget: false,
    projectCount: 2
  })
  expect(aeroDirectTargetIsKnown(setups, { initialRepoId: 'a' }, picked('a', 'A'))).toBe(true)
  expect(aeroDirectTargetIsKnown(setups, { initialRepoId: 'a' }, picked('a-remote', 'A'))).toBe(
    true
  )
  expect(aeroDirectTargetIsKnown(setups, { initialRepoId: 'b' }, picked('a', 'A'))).toBe(false)
  expect(aeroDirectTargetIsKnown(setups, {}, picked('a', 'A'))).toBe(false)
  expect(aeroDirectTargetIsKnown(setups, {}, { ...picked('a', 'A'), projectCount: 1 })).toBe(true)
})
