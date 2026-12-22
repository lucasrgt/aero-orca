import type { AeroClaudeDesktopState } from '../../shared/aero/aero-claude-desktop'
import { getRepoExecutionHostId } from '../../shared/execution-host/execution-host'
import {
  isPathInsideOrEqual,
  normalizeRuntimePathForComparison
} from '../../shared/file-access/cross-platform-path'
import type { Repo } from '../../shared/repository/repo-types'
import { resolveAeroDataDir } from './data-store/aero-data-location'
import { aeroRealpath, readAeroDataStoreEntries } from './data-store/aero-data-store-file'

const key = normalizeRuntimePathForComparison
// Resolving a network or WSL path can wait on a share or start a distro.
const isUnc = (path: string): boolean => /^[\\/]{2}/.test(path)
const localRepos = (repos: readonly Repo[]): Repo[] =>
  repos.filter((repo) => getRepoExecutionHostId(repo) === 'local')

async function linkedRepoId(
  repos: readonly Repo[],
  projectPath: string
): Promise<string | undefined> {
  const local = localRepos(repos)
  const exact = local.find((repo) => key(repo.path) === key(projectPath))
  if (exact) {
    return exact.id
  }
  const real = await Promise.all(
    local.map(async (repo) =>
      isUnc(repo.path) ? repo.path : aeroRealpath(repo.path).catch(() => repo.path)
    )
  )
  return local.find((_repo, index) => key(real[index]!) === key(projectPath))?.id
}

/**
 * The repos whose data is inside AppData, where Windows redirects files a Store app creates to a private
 * folder, which may cover its MCP servers. Only the linked project is resolved on disk; the others go by
 * their listed path and the store mapping, so an unreachable drive never holds up Settings.
 */
async function storeCopyRiskRepoIds(
  repos: readonly Repo[],
  linked: { repoId: string; projectPath: string } | null,
  configDirs: readonly string[],
  env: NodeJS.ProcessEnv
): Promise<string[]> {
  const { LOCALAPPDATA: local, APPDATA: roaming } = env
  if (!local || !configDirs.some((dir) => isPathInsideOrEqual(local, dir))) {
    return []
  }
  const [stores, linkedDir] = await Promise.all([
    readAeroDataStoreEntries().catch(() => []),
    // A store that cannot be resolved is refused by the server itself.
    linked ? resolveAeroDataDir(linked.projectPath).catch(() => null) : null
  ])
  const dataOf = (repo: Repo): string =>
    (repo.id === linked?.repoId ? linkedDir : null) ??
    stores.find((entry) => key(entry.project) === key(repo.path))?.store ??
    repo.path
  return localRepos(repos)
    .filter((repo) =>
      [local, roaming].some((root) => root !== undefined && isPathInsideOrEqual(root, dataOf(repo)))
    )
    .map((repo) => repo.id)
}

/** Adds what the settings rows need to know about the projects. */
export async function withProjects(
  state: AeroClaudeDesktopState,
  repos: readonly Repo[],
  configDirs: readonly string[],
  { platform = process.platform, env = process.env } = {}
): Promise<AeroClaudeDesktopState> {
  const { projectPath } = state
  const repoId = projectPath === null ? undefined : await linkedRepoId(repos, projectPath)
  const linked = projectPath !== null && repoId ? { repoId, projectPath } : null
  const atRisk =
    platform === 'win32' ? await storeCopyRiskRepoIds(repos, linked, configDirs, env) : []
  return {
    ...state,
    ...(repoId ? { repoId } : {}),
    ...(atRisk.length > 0 ? { storeCopyRiskRepoIds: atRisk } : {})
  }
}
