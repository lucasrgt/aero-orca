import type { AeroClaudeDesktopState } from '../../shared/aero/aero-claude-desktop'
import { getRepoExecutionHostId } from '../../shared/execution-host/execution-host'
import {
  isPathInsideOrEqual,
  normalizeRuntimePathForComparison
} from '../../shared/file-access/cross-platform-path'
import type { Repo } from '../../shared/repository/repo-types'
import { resolveAeroDataDir } from './data-store/aero-data-location'
import { aeroRealpath } from './data-store/aero-data-store-file'

const key = normalizeRuntimePathForComparison
// Resolving a network or WSL path can wait on a share or start a distro.
const isUnc = (path: string): boolean => /^[\\/]{2}/.test(path)

async function linkedRepoId(
  repos: readonly Repo[],
  projectPath: string
): Promise<string | undefined> {
  const local = repos.filter((repo) => getRepoExecutionHostId(repo) === 'local')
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

/** Windows redirects files a Store app creates in AppData to a private folder, which may cover its MCP servers. */
async function isStoreCopyRisk(
  projectPath: string,
  configDirs: readonly string[],
  env: NodeJS.ProcessEnv
): Promise<boolean> {
  const { LOCALAPPDATA: local, APPDATA: roaming } = env
  if (!local || !configDirs.some((dir) => isPathInsideOrEqual(local, dir))) {
    return false
  }
  // A store that cannot be resolved is refused by the server itself.
  const dataDir = await resolveAeroDataDir(projectPath).catch(() => null)
  return (
    dataDir !== null &&
    [local, roaming].some((root) => root !== undefined && isPathInsideOrEqual(root, dataDir))
  )
}

/** Adds what the settings row needs to know about the linked project. */
export async function withLinkedProject(
  state: AeroClaudeDesktopState,
  repos: readonly Repo[],
  configDirs: readonly string[],
  { platform = process.platform, env = process.env } = {}
): Promise<AeroClaudeDesktopState> {
  if (state.projectPath === null) {
    return state
  }
  const [repoId, risk] = await Promise.all([
    linkedRepoId(repos, state.projectPath),
    platform === 'win32' && isStoreCopyRisk(state.projectPath, configDirs, env)
  ])
  return { ...state, ...(repoId ? { repoId } : {}), ...(risk ? { storeCopyRisk: true } : {}) }
}
