import { createHash } from 'node:crypto'
import { lstat, open, readdir, realpath } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { runAeroAutopilotGit } from './aero-autopilot-git'
import { aeroAutopilotPolicyPath } from '../data-store/aero-data-location'
import { readGuardedFile } from '../aero-workspace-files'

type ControlSnapshot = { paths: string[]; entries: Map<string, string> }

async function capture(paths: string[]): Promise<ControlSnapshot> {
  const entries = new Map<string, string>()
  let bytes = 0
  async function visit(path: string): Promise<void> {
    let info
    try {
      info = await lstat(path)
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        entries.set(path, 'missing')
        return
      }
      throw error
    }
    if (entries.size >= 1024 || info.isSymbolicLink()) {
      throw new Error('Autopilot control snapshot refused a link or too many entries')
    }
    if (info.isDirectory()) {
      entries.set(path, 'directory')
      for (const name of (await readdir(path)).sort()) {
        await visit(join(path, name))
      }
    } else if (info.isFile()) {
      bytes += info.size
      if (info.size > 4 * 1024 * 1024 || bytes > 16 * 1024 * 1024) {
        throw new Error('Autopilot control snapshot exceeded its byte limit')
      }
      const handle = await open(path, 'r')
      try {
        const opened = await handle.stat()
        if (
          !opened.isFile() ||
          opened.dev !== info.dev ||
          opened.ino !== info.ino ||
          opened.size !== info.size
        ) {
          throw new Error('Autopilot control file changed while opening it')
        }
        const buffer = Buffer.alloc(info.size + 1)
        let length = 0
        while (length < buffer.length) {
          const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length)
          if (bytesRead === 0) {
            break
          }
          length += bytesRead
        }
        if (length !== info.size) {
          throw new Error('Autopilot control file changed while reading it')
        }
        entries.set(
          path,
          `${info.mode}:${createHash('sha256').update(buffer.subarray(0, length)).digest('hex')}`
        )
      } finally {
        await handle.close()
      }
    } else {
      throw new Error('Autopilot control snapshot requires regular files and directories')
    }
  }
  for (const path of paths) {
    await visit(path)
  }
  return { paths, entries }
}

export async function takeAeroAutopilotSnapshot(
  root: string,
  extraPaths: string[] = [],
  options: { includeWorktreeState?: boolean } = {}
): Promise<ControlSnapshot> {
  const commonGiven = (await runAeroAutopilotGit(root, ['rev-parse', '--git-common-dir'])).trim()
  const common = await realpath(isAbsolute(commonGiven) ? commonGiven : resolve(root, commonGiven))
  const gitGiven = (await runAeroAutopilotGit(root, ['rev-parse', '--absolute-git-dir'])).trim()
  const gitDirectory = await realpath(gitGiven)
  const snapshot = await capture(
    [
      join(root, '.git'),
      await aeroAutopilotPolicyPath(root),
      join(root, '.nya'),
      ...(options.includeWorktreeState === false ? [] : ['index', 'HEAD']).map((path) =>
        join(gitDirectory, path)
      ),
      join(gitDirectory, 'config.worktree'),
      ...extraPaths,
      ...['config', 'config.worktree', 'hooks', 'info', 'refs/replace', 'packed-refs'].map((path) =>
        join(common, path)
      )
    ].filter((path) => path !== join(root, '.git') || common !== join(root, '.git'))
  )
  const readText = async (path: string): Promise<string> => {
    const result = await readGuardedFile(common, join(common, path))
    if (result.status === 'skipped') {
      throw new Error('Autopilot could not safely read a Git history control file')
    }
    return result.status === 'read' ? result.text : ''
  }
  const replacements = await readdir(join(common, 'refs', 'replace')).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return []
      }
      throw error
    }
  )
  const grafts = await readText('info/grafts')
  const packed = await readText('packed-refs')
  if (replacements.length > 0 || grafts.length > 0 || / refs\/replace\//.test(packed)) {
    throw new Error('Autopilot refuses replacement refs and history grafts')
  }
  return snapshot
}

export async function assertAeroAutopilotSnapshot(snapshot: ControlSnapshot): Promise<void> {
  const current = await capture(snapshot.paths)
  if (
    current.entries.size !== snapshot.entries.size ||
    [...snapshot.entries].some(([path, hash]) => current.entries.get(path) !== hash)
  ) {
    throw new Error('Autopilot control files changed; verification stopped')
  }
}
