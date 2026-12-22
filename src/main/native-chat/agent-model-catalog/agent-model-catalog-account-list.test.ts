import { expect, it } from 'vitest'
import { seedAccountList } from './agent-model-catalog-account-list'
import type { AgentModelCatalogServiceDeps } from './agent-model-catalog-service-contract'
import { AgentModelCatalogStore, type AgentModelCatalogSuccess } from './agent-model-catalog-store'

const models = (ids: string[]): AgentModelCatalogSuccess['models'] =>
  ids.map((id, index) => ({ id, label: id, isDefault: index === 0, efforts: [] }))

it('does not seed the account list from a listing kept through an unavailable probe', () => {
  const store = new AgentModelCatalogStore({ now: () => 1000 })
  store.recordSuccess(
    'exact',
    'claude',
    { origin: 'probe', complete: true, models: models(['claude-sonnet', 'gateway-model']) },
    'discovery'
  )
  store.recordSuccess(
    'exact',
    'claude',
    {
      origin: 'probe',
      complete: true,
      models: models(['claude-sonnet']),
      unavailable: { reason: 'notSignedIn', account: 'system' }
    },
    'discovery'
  )
  expect(store.get('exact')?.unavailable).toBe(true)
  expect(store.get('exact')?.models.map((model) => model.id)).toEqual([
    'claude-sonnet',
    'gateway-model'
  ])

  seedAccountList(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: seedAccountList reads only deps.store.
    { store } as unknown as AgentModelCatalogServiceDeps,
    {
      exact: true,
      fingerprint: 'exact',
      base: 'base',
      accountListing: true
    },
    'claude'
  )

  expect(store.get('base')).toBeNull()
})
