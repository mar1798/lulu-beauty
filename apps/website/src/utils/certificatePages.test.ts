import { describe, expect, it, vi } from 'vitest'
import type { IProduct } from 'widgets/types'
import {
  certificateBreadcrumbs,
  certificateDescription,
  certificateFaceValues,
  certificateFromProduct,
  certificateTitle,
  effectiveFaceValueId,
  isCertificate,
} from './certificatePages'
import { certificateLd } from './jsonLd'

/* Баррели `widgets/*` тянут стили vanilla-extract - подмена та же, что в `jsonLd.test.ts`. */
vi.mock('widgets/atoms', () => ({
  formatPrice: (priceCents: number): string => `${priceCents / 100} сом`,
}))

vi.mock('widgets/utils', async () => ({
  ...(await vi.importActual<object>('../../../../packages/widgets/src/utils/variants')),
  ...(await vi.importActual<object>('../../../../packages/widgets/src/utils/volume')),
  ...(await vi.importActual<object>('../../../../packages/widgets/src/utils/gtin')),
}))

const design = (overrides: Partial<IProduct> = {}): IProduct => ({
  id: 'c-1',
  name: 'Весенний сертификат',
  slug: 'vesenniy',
  description: 'Подарок на любой уход',
  descriptionHtml: null,
  brand: null,
  searchName: null,
  altNames: [],
  priceCents: 300_000,
  volumeMl: null,
  categoryId: null,
  inStock: true,
  isFeatured: false,
  shadeLabel: 'TONE',
  kind: 'GIFT_CERTIFICATE',
  images: [],
  variants: [
    { id: 'v-3', volumeMl: null, priceCents: 300_000, inStock: true, faceValueCents: 300_000 },
    { id: 'v-5', volumeMl: null, priceCents: 500_000, inStock: false, faceValueCents: 500_000 },
    { id: 'v-10', volumeMl: null, priceCents: 1_000_000, inStock: true, faceValueCents: 1_000_000 },
  ],
  deletedAt: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...overrides,
})

describe('страница дизайна сертификата', () => {
  it('узнаёт сертификат по kind, товар без kind - обычный', () => {
    expect(isCertificate(design())).toBe(true)
    expect(isCertificate(design({ kind: 'PRODUCT' }))).toBe(false)
    expect(isCertificate(design({ kind: undefined }))).toBe(false)
  })

  it('номиналы - варианты с суммой, id варианта', () => {
    expect(certificateFaceValues(design()).map(value => value.id)).toEqual(['v-3', 'v-5', 'v-10'])
    expect(certificateFromProduct(design()).faceValues[1]).toEqual({
      id: 'v-5',
      faceValueCents: 500_000,
      inStock: false,
    })
  })

  it('выбор: явный, потом из адреса, потом первый в наличии; кончившийся не берётся', () => {
    const values = certificateFaceValues(design())

    expect(effectiveFaceValueId(values, 'v-10', 'v-3')).toBe('v-10')
    expect(effectiveFaceValueId(values, null, 'v-10')).toBe('v-10')
    expect(effectiveFaceValueId(values, 'v-5', null)).toBe('v-3')
    expect(effectiveFaceValueId(values, 'чужой', 'чужой')).toBe('v-3')
    expect(effectiveFaceValueId([], null, null)).toBeNull()
  })

  it('крошки ведут через «Подарочные сертификаты»', () => {
    expect(certificateBreadcrumbs(design())).toEqual([
      { name: 'Главная', path: '/' },
      { name: 'Подарочные сертификаты', path: '/certificates' },
      { name: 'Весенний сертификат', path: '/catalog/vesenniy' },
    ])
  })

  it('заголовок и описание называют сертификат и цену «от»', () => {
    expect(certificateTitle(design())).toBe('Весенний сертификат | Sululu')
    expect(certificateDescription(design())).toContain('от 3000 сом')
  })

  it('searchName заменяет название в заголовке и описании', () => {
    const product = design({ searchName: 'Весна' })

    expect(certificateTitle(product)).toBe('Весна - подарочный сертификат | Sululu')
    expect(certificateDescription(product)).toMatch(/^Весна: /)
  })

  it('название со словом «сертификат» не получает второго', () => {
    const product = design({ name: 'Подарочный сертификат Sululu' })

    expect(certificateTitle(product)).toBe('Подарочный сертификат Sululu | Sululu')
    expect(certificateDescription(product)).toMatch(/^Подарочный сертификат Sululu от Sululu, /)
  })

  it('длинное название теряет `| Sululu`, но не обрезается', () => {
    const name = 'Очень длинное название весеннего дизайна'
    const title = certificateTitle(design({ name }))

    expect(title).toBe(`${name} - подарочный сертификат`)
    expect(title).not.toContain('| Sululu')
    expect(certificateTitle(design({ name: 'Я'.repeat(80) }))).toContain('Я'.repeat(80))
  })

  it('с названием в 60 знаков описание не длиннее 160', () => {
    const description = certificateDescription(design({ name: 'Я'.repeat(60) }))

    expect(description.length).toBeLessThanOrEqual(160)
    expect(description).toContain('Я'.repeat(60))
  })
})

describe('certificateLd', () => {
  it('без описания владельца описание берётся из certificateDescription', () => {
    const node = certificateLd(design({ name: 'Сертификат на день рождения', description: null }))

    expect(String(node.description)).not.toContain('Подарочный сертификат Сертификат')
    expect(node.description).toBe(
      certificateDescription(design({ name: 'Сертификат на день рождения', description: null }))
    )
  })

  it('несколько номиналов - Product с AggregateOffer, без марки и штрихкода', () => {
    const node = certificateLd(design())

    expect(node['@type']).toBe('Product')
    expect(node.brand).toBeUndefined()
    expect(node.offers).toMatchObject({
      '@type': 'AggregateOffer',
      lowPrice: '3000',
      highPrice: '10000',
      offerCount: 3,
      priceCurrency: 'KGS',
      availability: 'https://schema.org/InStock',
    })
  })

  it('один номинал - обычный Offer; вне наличия - PreOrder', () => {
    const node = certificateLd(
      design({
        inStock: false,
        variants: [
          {
            id: 'v-3',
            volumeMl: null,
            priceCents: 300_000,
            inStock: false,
            faceValueCents: 300_000,
          },
        ],
      })
    )

    expect(node.offers).toMatchObject({
      '@type': 'Offer',
      price: '3000',
      availability: 'https://schema.org/PreOrder',
    })
  })
})
