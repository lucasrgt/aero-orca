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
  requestAeroDirectCreate({ initialRepoId: 'a' }, 10_000)
  requestAeroDirectCreate({ initialRepoId: 'a' }, 15_000)
  requestAeroDirectCreate({ initialRepoId: 'b' }, 15_100)
  expect(readAeroDirectCreates().map(({ data }) => data.initialRepoId)).toEqual(['a', 'b'])

  settleAeroDirectCreate(readAeroDirectCreates()[1].id)
  requestAeroDirectCreate({ initialRepoId: 'b' }, 15_300)
  expect(readAeroDirectCreates()).toHaveLength(1)
  requestAeroDirectCreate({ initialRepoId: 'b' }, 16_000)
  expect(readAeroDirectCreates()).toHaveLength(2)
})

it('refuses a project the user is not in and did not click', () => {
  const state = {
    activeRepoId: 'a',
    projectHostSetups: [
      { repoId: 'a', projectId: 'A' },
      { repoId: 'a-remote', projectId: 'A' },
      { repoId: 'b', projectId: 'B' }
    ]
  }
  const picked = (repoId: string, projectId: string) => ({
    repoId,
    projectId,
    folderTarget: false,
    projectCount: 2
  })
  expect(aeroDirectTargetIsKnown(state, {}, picked('a', 'A'))).toBe(true)
  expect(aeroDirectTargetIsKnown(state, {}, picked('a-remote', 'A'))).toBe(true)
  expect(aeroDirectTargetIsKnown(state, { initialRepoId: 'b' }, picked('a', 'A'))).toBe(false)
  const nowhere = { ...state, activeRepoId: null }
  expect(aeroDirectTargetIsKnown(nowhere, {}, picked('a', 'A'))).toBe(false)
  expect(aeroDirectTargetIsKnown(nowhere, {}, { ...picked('a', 'A'), projectCount: 1 })).toBe(true)
})
