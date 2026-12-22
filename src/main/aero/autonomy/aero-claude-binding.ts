import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { CLAUDE_USER_CONFIG_DIR_ENV } from '../../../shared/agent-accounts/claude/claude-profile-routing'
import type { RateLimitService } from '../../rate-limits/service/rate-limit-service'
import { getClaudeProfileRouter } from '../../claude-accounts/profiles/routing/claude-profile-installed-router'
import type { ClaudeProfileRouter } from '../../claude-accounts/profiles/routing/claude-profile-router'
import { applyClaudeEnvPatch } from '../../claude-accounts/runtime-auth/environment'
import { aeroSubscriptionClaudeEnv } from './aero-claude-child-env'
import { readUserClaudeConfigDir } from '../../claude-accounts/profiles/claude-profile-paths'
import { refuseManagedClaudeSettings } from './aero-claude-managed-settings'
import type { ClaudeRuntimeAuthPreparation } from '../../claude-accounts/runtime-auth/runtime-auth-types'
import { isAeroClaudeSystemReading } from '../../../shared/aero/aero-autonomy-control'
import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'

export type AeroClaudeBinding = {
  route: 'account' | 'covered' | 'system'
  configDir: string
  provenance: string
  accountId: string | null
  key: string
  login: { email: string; organizationUuid: string | null }
}
/** The account or its reading is another one, unlike a login that could not be read just now. */
export class AeroClaudeAccountMismatch extends Error {}
export type AeroUsageService = Pick<
  RateLimitService,
  'getState' | 'onStateChange' | 'requestUsageReading' | 'usageReadingAccount'
>
export const pathKey = (path: string) =>
  process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path)

function describe(
  router: ClaudeProfileRouter,
  preparation: ClaudeRuntimeAuthPreparation
): AeroClaudeBinding {
  const selected = router.selectedProfile(),
    id = preparation.readingAccount?.accountId ?? null
  const route = id ? 'account' : selected ? 'covered' : 'system'
  if (
    (id && selected?.accountId !== id) ||
    (route === 'covered' && !router.coveredBySystemDefault(selected!.accountId))
  ) {
    throw new Error('The selected Claude account route cannot be verified')
  }
  const login = id ? router.accountLogin(id) : router.systemDefaultLogin()
  if (!login) {
    throw new Error('The Claude login identity is unavailable')
  }
  const identity = {
    email: login.email.trim().toLowerCase(),
    organizationUuid: login.organizationUuid
  }
  const key = createHash('sha256')
    .update(
      JSON.stringify({
        route,
        id: id ?? selected?.accountId ?? null,
        identity,
        home: pathKey(preparation.configDir)
      })
    )
    .digest('hex')
  return {
    route,
    configDir: preparation.configDir,
    provenance: preparation.provenance,
    accountId: id ?? selected?.accountId ?? null,
    key,
    login: identity
  }
}

function assertSource(
  binding: AeroClaudeBinding,
  limits: ProviderRateLimits | null,
  service: AeroUsageService
): void {
  const source = service.usageReadingAccount('claude')
  if (
    !source ||
    pathKey(source.home) !== pathKey(binding.configDir) ||
    source.provenance !== binding.provenance ||
    limits?.usageMetadata?.authProvenance !== binding.provenance
  ) {
    throw new AeroClaudeAccountMismatch(
      'The Claude usage reading comes from a different account route'
    )
  }
  if (binding.route === 'account') {
    const account = limits?.usageMetadata?.readingAccount
    if (
      !account ||
      account.accountId !== binding.accountId ||
      account.runtime !== 'host' ||
      account.wslDistro
    ) {
      throw new AeroClaudeAccountMismatch(
        'The Claude usage reading belongs to another saved account'
      )
    }
  } else if (!isAeroClaudeSystemReading(limits)) {
    throw new AeroClaudeAccountMismatch('The Claude System default reading cannot be verified')
  }
}

async function freshReading(service: AeroUsageService): Promise<ProviderRateLimits | null> {
  const after = Date.now()
  let unsubscribe = () => {}
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await new Promise<ProviderRateLimits | null>((resolveReading, reject) => {
      unsubscribe = service.onStateChange(({ rateLimits }) => {
        const claude = rateLimits.claude
        if (claude && claude.updatedAt >= after && claude.status !== 'fetching') {
          resolveReading(claude)
        }
      })
      timer = setTimeout(
        () =>
          reject(
            new Error('A fresh Claude usage reading did not arrive; no autonomy run was started')
          ),
        60_000
      )
      if (!service.requestUsageReading('claude', { notWithinMs: 0 })) {
        reject(
          new Error(
            'The native usage reader deferred this request; retry after its current read or backoff completes'
          )
        )
      }
    })
  } finally {
    unsubscribe()
    if (timer) {
      clearTimeout(timer)
    }
  }
}

export async function currentAeroClaudeBinding(service: AeroUsageService) {
  await refuseManagedClaudeSettings()
  const router = getClaudeProfileRouter()
  if (!router) {
    throw new Error('The Claude account router is unavailable')
  }
  const preparation = router.preparation()
  const binding = describe(router, preparation)
  return {
    router,
    preparation,
    binding,
    assertReading: (limits: ProviderRateLimits | null) => assertSource(binding, limits, service)
  }
}

/** `recent` accepts the last usage reading; the caller must then refuse a stale one itself. */
export async function bindAeroClaudeAccount(
  service: AeroUsageService,
  baseEnv: NodeJS.ProcessEnv,
  options: { recent?: boolean } = {}
) {
  await refuseManagedClaudeSettings()
  const router = getClaudeProfileRouter()
  if (!router) {
    throw new Error('The Claude account router is unavailable')
  }
  const preparation = await router.prepareLaunch()
  const binding = describe(router, preparation)
  const limits = options.recent ? (await service.getState()).claude : await freshReading(service)
  assertSource(binding, limits, service)
  const current = describe(router, router.preparation())
  if (JSON.stringify(current) !== JSON.stringify(binding)) {
    throw new Error('The Claude account changed while its usage was being read')
  }
  // The macOS usage reader falls back to this process's folder for its Keychain item.
  if (
    process.platform === 'darwin' &&
    router.userConfigDir() === undefined &&
    readUserClaudeConfigDir(process.env) !== undefined
  ) {
    throw new Error(
      'Your login shell and Orca disagree about CLAUDE_CONFIG_DIR; the measured account cannot be verified'
    )
  }
  // Only the binding selects the home and the credential; the inherited Claude variables are gone.
  const env = applyClaudeEnvPatch(aeroSubscriptionClaudeEnv(baseEnv), preparation.envPatch, {
    stripAuthEnv: true
  })
  if (binding.route !== 'account') {
    const configured = router.terminalEnv({ runtime: 'host' })[CLAUDE_USER_CONFIG_DIR_ENV]
    if (configured) {
      if (!isAbsolute(configured.trim())) {
        throw new Error('Autonomy requires an absolute Claude configuration directory')
      }
      // The Keychain entry follows the literal spelling; the usage reader uses the normalized one.
      if (process.platform === 'darwin' && configured !== router.userConfigDir()) {
        throw new Error(
          'Autonomy requires CLAUDE_CONFIG_DIR written as a normalized absolute path on macOS'
        )
      }
      env.CLAUDE_CONFIG_DIR = configured
    }
  }
  const actual = env.CLAUDE_CONFIG_DIR?.trim()
  const explicit = binding.route === 'account' || Boolean(router.userConfigDir())
  // An unset value makes the child resolve its own home the way Node does.
  const childHome = (process.platform === 'win32' ? env.USERPROFILE : env.HOME)?.trim() || homedir()
  if (
    Boolean(actual) !== explicit ||
    pathKey(actual ?? join(childHome, '.claude')) !== pathKey(binding.configDir)
  ) {
    throw new Error(
      'The runner environment does not select the Claude account whose quota was read'
    )
  }
  const assertSameAccount = () => {
    if (JSON.stringify(describe(router, router.preparation())) !== JSON.stringify(binding)) {
      throw new AeroClaudeAccountMismatch(
        'The Claude account changed; the autonomy budget cannot be measured'
      )
    }
  }
  const assertCurrent = (reading: ProviderRateLimits | null) => {
    assertSameAccount()
    assertSource(binding, reading, service)
  }
  return { binding, env, limits, assertSameAccount, assertCurrent }
}
