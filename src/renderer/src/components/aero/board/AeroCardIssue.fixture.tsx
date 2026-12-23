import { defineFixture } from '../../../component-fixtures/component-fixture'
import type { AeroKanbanPanelCard } from '../../../../../shared/aero/aero-kanban-panel'
import type { AeroIssueDraft } from '../../../../../shared/aero/intake/aero-card-issue'
import { AeroCardEffort } from './AeroCardEffort'
import { AeroCardIssue } from './AeroCardIssue'

const card: AeroKanbanPanelCard = {
  id: 'export-csv',
  title: 'Export the report as CSV',
  desc: 'Add a button that saves the open report as a CSV file.',
  column: 'todo',
  priority: 'high',
  effort: 'xhigh',
  subtasks: []
}
const draft: AeroIssueDraft = {
  repository: 'example/reports',
  title: card.title,
  body: `${card.desc}\n\n---\nCreated from an Aero Orca card (aero-card-0123456789abcdef0123).`,
  digest: '0'.repeat(64),
  secret: false
}
const props = { path: '/example', board: 'autopilot', card, onChanged: async () => undefined }

const dialog = (shown: AeroIssueDraft) =>
  defineFixture({
    width: 340,
    setup: () => {
      Object.assign(window.api, { aeroKanban: { issueDraft: async () => shown } })
    },
    render: () => <AeroCardIssue {...props} />,
    interact: async (frame) => {
      frame.querySelector<HTMLButtonElement>('button')?.click()
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
  })

export const beforeCreating = dialog(draft)
export const withSecret = dialog({ ...draft, secret: true })
export const effortAndIssue = defineFixture({
  width: 340,
  render: () => (
    <div className="space-y-3 p-3">
      <AeroCardEffort {...props} />
      <AeroCardIssue {...props} />
      <AeroCardIssue
        {...props}
        card={{ ...card, desc: '[src: gh/example/reports#42]\nAdd a button.' }}
      />
    </div>
  )
})
