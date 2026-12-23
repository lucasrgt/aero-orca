import { defineFixture } from '../../../component-fixtures/component-fixture'
import { AeroKnowledgeMap } from './AeroKnowledgeMap'

const AREAS = ['arch', 'ui/board', 'ui/chat', 'release', 'testing']
const KINDS = ['references', 'depends_on', 'references', 'replaces', 'duplicates']
const rows = Array.from({ length: 34 }, (_, index) => ({
  id: `note-${index}`,
  title: `Demo note ${index} about the ${AREAS[index % AREAS.length]} area`,
  cell: AREAS[index % AREAS.length],
  type: 'fact',
  provenance: 'observado',
  updated: '2026-01-01T00:00:00Z',
  links: index % 7,
  stale: index % 9 === 0,
  retired: index % 11 === 5
}))
const edges = rows.slice(5).map(({ id }, index) => ({
  from: id,
  to: `note-${(index * 3) % 20}`,
  kind: KINDS[index % KINDS.length],
  inferred: index % 2 === 0
}))

export const panel = defineFixture({
  width: 340,
  render: () => (
    <div className="flex h-[560px] flex-col bg-background">
      <AeroKnowledgeMap rows={rows} edges={edges} onOpen={() => undefined} />
    </div>
  )
})
