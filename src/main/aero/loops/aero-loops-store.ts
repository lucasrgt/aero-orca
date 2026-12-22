import { mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { parseAeroChatLoops, type AeroChatLoop } from '../../../shared/aero/aero-chat-loop'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'

/** The one copy of every chat's loop. `saved` resolves only once the state is on disk. */
export class AeroLoopsStore {
  private writing: Promise<void> = Promise.resolve()

  private constructor(
    private readonly path: string,
    private readonly onChange: (list: AeroChatLoop[]) => void,
    private list: AeroChatLoop[]
  ) {}

  static async open(
    path: string,
    onChange: (list: AeroChatLoop[]) => void
  ): Promise<AeroLoopsStore> {
    // No file yet: nothing loops.
    const raw = await readFile(path, 'utf8').catch(() => null)
    return new AeroLoopsStore(path, onChange, parseAeroChatLoops(raw))
  }

  read(): AeroChatLoop[] {
    return this.list
  }

  get(id: string): AeroChatLoop | null {
    return this.read().find((loop) => loop.id === id) ?? null
  }

  /** A chat runs one loop; a finished one gives way. */
  add(loop: AeroChatLoop): boolean {
    const others = this.read().filter((entry) => entry.sessionId === loop.sessionId)
    if (others.some((entry) => entry.phase.kind !== 'ended')) {
      return false
    }
    this.commit([...this.read().filter((entry) => !others.includes(entry)), loop])
    return true
  }

  /** `change` returns the same loop to leave it, or null to remove it. */
  update(id: string, change: (loop: AeroChatLoop) => AeroChatLoop | null): void {
    const loop = this.get(id)
    const next = loop && change(loop)
    if (!loop || next === loop) {
      return
    }
    this.commit(this.read().flatMap((entry) => (entry !== loop ? [entry] : next ? [next] : [])))
  }

  /** Rejects when the newest state did not reach the disk. */
  saved(): Promise<void> {
    return this.writing
  }

  private commit(next: AeroChatLoop[]): void {
    this.list = next
    this.onChange(next)
    const contents = `${JSON.stringify(next, null, 2)}\n`
    this.writing = this.writing
      .catch(() => {})
      .then(async () => {
        await mkdir(dirname(this.path), { recursive: true })
        await writePluginFileAtomically(this.path, contents)
      })
    this.writing.catch((error: unknown) => console.warn('[aero] Saving chat loops failed', error))
  }
}
