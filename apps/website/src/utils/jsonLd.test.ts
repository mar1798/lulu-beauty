import { describe, expect, it, vi } from 'vitest'
import type { IProduct } from 'widgets/types'
import { productLd } from './jsonLd'

/* Баррели `widgets/*` тянут стили vanilla-extract — подмена та же, что в `seo.test.ts`. */
vi.mock('widgets/atoms', () => ({
  formatPrice: (priceCents: number): string => `${priceCents / 100} сом`,
}))

vi.mock('widgets/utils', async () => ({
  ...(await vi.importActual<object>('../../../../packages/widgets/src/utils/variants')),
  ...(await vi.importActual<object>('../../../../packages/widgets/src/utils/volume')),
}))

const product = (overrides: Partial<IProduct> = {}): IProduct => ({
  id: 'p-1',
  name: 'B:Lab 9:1 Perfect Balance Toner',
  slug: 'b-lab-toner',
  description: null,
  descriptionHtml: null,
  brand: 'B:Lab',
  brandInfo: { name: 'B:Lab', slug: 'b-lab', altNames: ['Б Лаб', 'Би Лаб'] },
  altNames: ['тонер 9:1'],
  searchName: null,
  priceCents: 224_000,
  volumeMl: 150,
  categoryId: null,
  inStock: true,
  isFeatured: false,
  shadeLabel: 'TONE',
  images: [],
  variants: [{ id: 'v-1', volumeMl: 150, priceCents: 224_000, inStock: true }],
  deletedAt: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...overrides,
})

describe('productLd и русские написания', () => {
  it('у товара - его «как ещё называют», у бренда - написания бренда', () => {
    const node = productLd(product(), null)

    expect(node.alternateName).toEqual(['тонер 9:1'])
    expect(node.brand).toEqual({
      '@type': 'Brand',
      name: 'B:Lab',
      alternateName: ['Б Лаб', 'Би Лаб'],
    })
    // Только `alternateName`: никаких `keywords`.
    expect(node).not.toHaveProperty('keywords')
  })

  it('без написаний `alternateName` не пишется вовсе', () => {
    const node = productLd(
      product({ altNames: [], brandInfo: { name: 'B:Lab', slug: 'b-lab', altNames: [] } }),
      null
    )

    expect(node).not.toHaveProperty('alternateName')
    expect(node.brand).toEqual({ '@type': 'Brand', name: 'B:Lab' })
  })

  it('товар без справочника берёт имя бренда строкой', () => {
    const node = productLd(product({ brandInfo: null, altNames: undefined }), null)

    expect(node.brand).toEqual({ '@type': 'Brand', name: 'B:Lab' })
    expect(node).not.toHaveProperty('alternateName')
  })
})
