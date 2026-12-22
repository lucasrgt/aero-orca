// Which local files an agent may copy onto a card. A board is shared and often committed, so a file from
// anywhere else on the machine, or one that looks like a secret, is refused before it is read.
import { lstat, realpath } from 'node:fs/promises'
import { basename, isAbsolute, relative, sep } from 'node:path'
import { readGuardedBytes } from '../../main/aero/aero-workspace-files'
import { AERO_KANBAN_ATTACHMENT_MAX_BYTES } from '../../shared/aero/aero-kanban-panel'
import { AeroKanbanError } from '../../shared/aero/aero-kanban-tables'
import { runAeroNyaGit } from './aero-nya-git'

const SECRET_FOLDER = /^\.(git|ssh|aws|azure|gnupg|kube|docker)$/i
const SECRET_FILE = [
  /^\.env/i,
  /\.env(\.|$)/i,
  /^id_(rsa|dsa|ecdsa|ed25519|xmss)/i,
  /[._-](rsa|dsa|ecdsa|ed25519)(_sk)?([._-]?key)?(\.(bak|old|orig|txt))?$/i,
  /\.tfstate(\.|$)/i,
  /\.tfvars(\.json)?$/i,
  /(^|[._-])token\.json$/i,
  /^\.?mcp\.json$/i,
  /credential/i,
  /^\.?secrets?([._-]|$)/i,
  /^service[._-]?account.*\.json$/i,
  /^auth\.json$/i,
  /^[._](npmrc|yarnrc\.yml|netrc|pypirc|pgpass|htpasswd|dockercfg|vault-token)$/i,
  /\.(pem|key|p8|p12|pfx|ppk|jks|keystore|kdbx|gpg|asc)$/i
]

/** The project and its git worktrees; a project without git is only its own folder. */
export async function aeroKanbanWorkspaceFolders(repo: string): Promise<string[]> {
  const listing = await runAeroNyaGit(repo, ['worktree', 'list', '--porcelain']).catch(() => '')
  const worktrees = listing
    .split(/\r?\n\r?\n/)
    .map((entry) => entry.split(/\r?\n/))
    .filter((lines) => !lines.includes('bare'))
    .flatMap((lines) => lines.filter((line) => line.startsWith('worktree ')))
  return [repo, ...worktrees.map((line) => line.slice('worktree '.length))]
}

function isSecret(inside: string): boolean {
  const parts = inside.split(sep)
  const name = parts.pop() ?? ''
  return (
    parts.some((part) => SECRET_FOLDER.test(part)) ||
    SECRET_FILE.some((pattern) => pattern.test(name))
  )
}

/** The bytes of an existing regular file that really is inside one of `folders`. */
export async function readAeroKanbanAttachmentSource(
  source: string,
  folders: readonly string[]
): Promise<{ name: string; bytes: Uint8Array }> {
  // a UNC or device path would make Windows reach the network or a device just by opening it
  if (!isAbsolute(source) || /^[\\/]{2}/.test(source)) {
    throw new AeroKanbanError('src must be the absolute path of an existing local file')
  }
  // the name of an NTFS stream hides the file it belongs to from the checks below
  if (process.platform === 'win32' && source.slice(2).includes(':')) {
    throw new AeroKanbanError('src names a stream inside a file; attach the file itself')
  }
  const found = await lstat(source).catch(() => undefined)
  if (found?.isSymbolicLink()) {
    throw new AeroKanbanError('src is a link; attach the file itself')
  }
  const real = found?.isFile() ? await realpath(source).catch(() => undefined) : undefined
  if (real === undefined) {
    throw new AeroKanbanError('src is not an existing regular file')
  }
  for (const folder of folders) {
    const root = await realpath(folder).catch(() => undefined)
    const inside = root === undefined ? '' : relative(root, real)
    if (
      root === undefined ||
      inside === '' ||
      /^\.\.([\\/]|$)/.test(inside) ||
      isAbsolute(inside)
    ) {
      continue
    }
    if (isSecret(inside)) {
      throw new AeroKanbanError('src looks like a secret (a key, a credential or an env file)')
    }
    const read = await readGuardedBytes(root, real, AERO_KANBAN_ATTACHMENT_MAX_BYTES, {
      singleLink: true
    })
    if (read.status !== 'read') {
      throw new AeroKanbanError(`src ${read.status === 'skipped' ? read.reason : 'disappeared'}`)
    }
    return { name: basename(real), bytes: read.bytes }
  }
  throw new AeroKanbanError(
    "src must be inside this project, one of its worktrees, or the app's own chat file folders"
  )
}
