import { defineFixture } from '../../../component-fixtures/component-fixture'
import type { AeroDecisionInbox as Inbox } from '../../../../../shared/aero/aero-decisions'
import { AeroDecisionInbox } from './AeroDecisionInbox'
import { AeroProjectOrder } from './AeroProjectOrder'

const inbox: Inbox = {
  repo: '/example',
  root: '/example',
  reportOnly: false,
  pending: [],
  badge: 0,
  decided: [],
  dismissed: [
    {
      board: 'autopilot',
      boardName: 'Autopilot',
      card: { id: 'csv', title: 'Export the report as CSV' },
      reason: 'Two issues ask for it, and the data is already in the report.',
      source: 'gh:example/reports#7',
      at: '2026-01-15T10:00:00+00:00'
    },
    {
      board: 'autopilot',
      boardName: 'Autopilot',
      card: { id: 'todo', title: 'Remove the TODO in the parser' },
      reason: '',
      source: 'todo:0a1b2c3d',
      at: ''
    }
  ]
}

export const dismissed = defineFixture({
  width: 340,
  render: () => (
    <div className="p-3">
      <AeroDecisionInbox
        path="/example"
        decisions={{ inbox, loading: false, reload: async () => undefined }}
      />
    </div>
  ),
  interact: (frame) => {
    const tab = [...frame.querySelectorAll<HTMLElement>('[role="tab"]')].at(-1)
    tab?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
  }
})

export const projectOrder = defineFixture({
  width: 340,
  setup: () => {
    const projectOrder = async () => [
      { path: '/work/reports', name: 'reports' },
      { path: '/work/storefront', name: 'storefront' },
      { path: '/work/a-long-name', name: 'internal-tools-with-a-rather-long-project-name' }
    ]
    Object.assign(window.api, { aeroAutonomy: { projectOrder } })
  },
  render: () => (
    <div className="p-3">
      <AeroProjectOrder />
    </div>
  ),
  interact: () => new Promise((resolve) => setTimeout(resolve, 200))
})
