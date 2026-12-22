import {
  aeroKnowledgeRevision,
  type AeroKnowledgeCorpus
} from '../../../cli/aero/aero-knowledge-corpus'
import type {
  AeroCuratorCard,
  AeroCuratorNoteView,
  AeroCuratorProposal
} from '../../../shared/aero/aero-curator'
import type { AeroKnowledgeIndex } from '../../../shared/aero/aero-knowledge-index'

function viewOf(index: AeroKnowledgeIndex, id: string): AeroCuratorNoteView | null {
  const item = index.byId.get(id)
  return item
    ? {
        title: item.title,
        body: item.body,
        type: item.type,
        provenance: item.provenance,
        tags: item.tags,
        evidence: item.evidence ?? ''
      }
    : null
}

/** A waiting proposal next to the notes it touches as they are now. */
export function aeroCuratorCard(
  corpus: AeroKnowledgeCorpus,
  proposal: AeroCuratorProposal
): AeroCuratorCard {
  const { change } = proposal
  const { index } = corpus
  if (change.op === 'create') {
    return { ...proposal, note: null, other: null, outdated: false }
  }
  if (change.op === 'link') {
    const note = viewOf(index, change.from)
    const other = viewOf(index, change.to)
    return { ...proposal, note, other, outdated: !note || !other }
  }
  return {
    ...proposal,
    note: viewOf(index, change.id),
    other: null,
    outdated: aeroKnowledgeRevision(corpus, change.id) !== change.revision
  }
}
