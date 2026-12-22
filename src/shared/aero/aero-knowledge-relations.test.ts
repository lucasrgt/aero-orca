import { describe, expect, it } from 'vitest'
import { buildAeroKnowledgeIndex } from './aero-knowledge-index'
import { makeAeroItem } from './aero-knowledge-test-items'

describe('titles cited inside note bodies', () => {
  it('finds exactly the titles each body contains, wherever they start or overlap', () => {
    const pieces = [
      'gateway retry',
      'gateway retry limit',
      'Ação de cobrança',
      'retry limits',
      'aaaaaaaaaaaaaa'
    ]
    const titles = Array.from(
      { length: 120 },
      (_, n) =>
        `${pieces[n % 5]}${n % 3 === 0 ? '' : ` ${pieces[(n * 7) % 5]}`}${n % 4 ? '' : ` ${n}`}`
    )
    const items = titles.map((title, n) =>
      makeAeroItem({
        id: `${String(n).padStart(8, '0')}-note`,
        title,
        body: `${n}x${titles[(n * 31) % 120].toUpperCase()}y ${titles[(n * 17) % 120]}${titles[(n * 53) % 120]}`
      })
    )
    const expected = items.flatMap((from) =>
      items
        .filter((to) => to !== from && to.title.length >= 12)
        .filter((to) => from.body.toLowerCase().includes(to.title.toLowerCase()))
        .map((to) => `${from.id}>${to.id}`)
    )
    const { relations } = buildAeroKnowledgeIndex(items)
    expect(expected.length).toBeGreaterThan(500)
    expect(relations.map(({ from, to }) => `${from}>${to}`)).toEqual(expected)
  })
})
