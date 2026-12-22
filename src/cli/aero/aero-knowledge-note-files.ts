import { readGuardedFile } from '../../main/aero/aero-workspace-files'
import {
  aeroDataFile,
  currentAeroDataLocation,
  redactAeroStoreText,
  type AeroDataLocator
} from '../../main/aero/data-store/aero-data-location'
import { aeroItemStoragePath } from '../../shared/aero/aero-knowledge-edits'
import type { AeroKnowledgeItem } from '../../shared/aero/aero-knowledge-item'
import {
  renderAeroKnowledgeItem,
  type AeroItemRecord
} from '../../shared/aero/aero-item-serializer'
import {
  pickAeroItemFileName,
  removeAeroItemFiles,
  removeOtherAeroItemFiles,
  writeAeroItemFile
} from './aero-item-file-writer'
import {
  aeroKnowledgeRevision,
  hashAeroItemText,
  locateAeroStoredItem,
  type AeroStoredNotes
} from './aero-knowledge-corpus'

export function changedAeroNote(): Error {
  return new Error('This note changed since it was read; review it again')
}

export function assertAeroNoteRevision(read: AeroStoredNotes, id: string, revision?: string): void {
  if (revision !== undefined && aeroKnowledgeRevision(read, id) !== revision) {
    throw changedAeroNote()
  }
}

/** The files of a note as `read` found them, changed only while they still hold what was read. */
export function createAeroNoteFiles(locate: AeroDataLocator) {
  const pathsOf = (read: AeroStoredNotes, id: string) => read.index.pathsById.get(id) ?? []

  const hasOneText = (read: AeroStoredNotes, id: string): boolean =>
    new Set(pathsOf(read, id).map((path) => read.hashes.get(path))).size <= 1

  /** One copy is shown, so changing or deleting the note would drop the text of the others unseen. */
  const assertOneText = (read: AeroStoredNotes, id: string): void => {
    if (!hasOneText(read, id)) {
      throw new Error(
        `These files carry the same note id but hold different text: ${pathsOf(read, id).join(', ')}. Keep one, or give the others their own id, then try again.`
      )
    }
  }

  /** An editor takes no lock: its save between the parse and the write must not be replaced. */
  const stillAsRead = async (
    read: AeroStoredNotes,
    id: string,
    rewriting: boolean
  ): Promise<boolean> => {
    const location = await currentAeroDataLocation(await locate())
    for (const path of pathsOf(read, id)) {
      const file = await readGuardedFile(location.guard, aeroDataFile(location, path))
      if (file.status !== 'read' || hashAeroItemText(file.text) !== read.hashes.get(path)) {
        return false
      }
      if (rewriting && file.invalidUtf8) {
        throw new Error(
          `${path} is not UTF-8 text, so saving it would lose its accents. Convert the file to UTF-8, then try again.`
        )
      }
    }
    return true
  }

  const filesOf = async (read: AeroStoredNotes, id: string): Promise<string[]> => {
    const location = await currentAeroDataLocation(await locate())
    return pathsOf(read, id).map((path) => aeroDataFile(location, path))
  }

  return {
    /** Writes the note where its cell and title belong; its other copies go. Answers the warnings. */
    store: async (read: AeroStoredNotes, record: AeroItemRecord): Promise<string[]> => {
      assertOneText(read, record.id)
      const root = await locate()
      const own = await filesOf(read, record.id)
      const { folders, fileName } = aeroItemStoragePath(record)
      const place = await pickAeroItemFileName(root, folders, fileName, own)
      const written = await writeAeroItemFile(
        root,
        folders,
        place.fileName,
        renderAeroKnowledgeItem(record),
        place.mode,
        () => stillAsRead(read, record.id, true)
      )
      const warnings = await removeOtherAeroItemFiles(root, own, written)
      const location = await currentAeroDataLocation(root)
      return warnings.map((warning) => redactAeroStoreText(location, warning))
    },
    /** Rewrites the note's own file in place, whatever its name. */
    rewrite: async (
      read: AeroStoredNotes,
      item: AeroKnowledgeItem,
      record: AeroItemRecord
    ): Promise<void> => {
      const root = await locate()
      const { folders, fileName } = locateAeroStoredItem(item)
      const written = await writeAeroItemFile(
        root,
        folders,
        fileName,
        renderAeroKnowledgeItem(record),
        'replace',
        () => stillAsRead(read, item.id, true)
      )
      // Copies that were equal would now differ, and the next save would have to refuse them.
      if (hasOneText(read, item.id)) {
        await removeOtherAeroItemFiles(root, await filesOf(read, item.id), written)
      }
    },
    /** Every copy goes, or a duplicate left by a crash would bring the note back. */
    remove: async (read: AeroStoredNotes, id: string): Promise<void> => {
      assertOneText(read, id)
      if (!(await stillAsRead(read, id, false))) {
        throw changedAeroNote()
      }
      await removeAeroItemFiles(await locate(), await filesOf(read, id))
    }
  }
}
