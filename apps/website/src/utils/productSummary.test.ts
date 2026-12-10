import { describe, expect, it, vi } from 'vitest'
import type { IProduct, IProductVariant } from 'widgets/types'
import { productSummary } from './productSummary'

/* Баррели `widgets/*` тянут стили vanilla-extract - подмена та же, что в `seo.test.ts`. */
vi.mock('widgets/atoms', () => ({
  formatPrice: (priceCents: number): string =>
    `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(priceCents / 100)} сом`,
}))

vi.mock('widgets/utils', async () => ({
  ...(await vi.importActual<object>('../../../../packages/widgets/src/utils/variants')),
  ...(await vi.importActual<object>('../../../../packages/widgets/src/utils/volume')),
  ...(await vi.importActual<object>('../../../../packages/widgets/src/utils/altNames')),
}))

/** `Intl` делит разряды неразрывным пробелом - в ожиданиях он обычный. */
const plain = (text: string): string => text.replace(/[\u00A0\u202F]/gu, ' ')

const variant = (overrides: Partial<IProductVariant> = {}): IProductVariant => ({
  id: `v-${Math.random()}`,
  volumeMl: 150,
  priceCents: 224_000,
  inStock: true,
  ...overrides,
})

const product = (overrides: Partial<IProduct> = {}): IProduct => ({
  id: 'p-1',
  name: 'Perfect Balance Toner',
  slug: 'b-lab-toner',
  description: null,
  descriptionHtml: null,
  brand: 'B:Lab',
  brandInfo: { name: 'B:Lab', slug: 'b-lab', altNames: ['Б Лаб'] },
  altNames: ['тонер 9:1'],
  searchName: null,
  priceCents: 224_000,
  volumeMl: 150,
  categoryId: 'c-1',
  inStock: true,
  isFeatured: false,
  shadeLabel: 'TONE',
  images: [],
  variants: [variant()],
  deletedAt: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...overrides,
})

/** Подкатегория в разделе - только она отвечает на «что это». */
const sub = (name: string): { name: string; parentId: string } => ({ name, parentId: 'section' })

const DELIVERY = 'доставка по Бишкеку, регионам Кыргызстана и в Казахстан.'

describe('productSummary', () => {
  it('товар в одном объёме: марка, название, написания, что это, объём, цена, доставка', () => {
    expect(plain(productSummary(product(), sub('Тонер')))).toBe(
      `B:Lab Perfect Balance Toner (Б Лаб / тонер 9:1) - тонер, 150 мл. Цена в Sululu - 2 240 сом, ${DELIVERY}`
    )
  })

  it('варианты с разной ценой: «от» минимальной цены и без объёма', () => {
    const summary = plain(
      productSummary(
        product({
          priceCents: 150_000,
          volumeMl: null,
          variants: [
            variant({ volumeMl: 50, priceCents: 224_000 }),
            variant({ volumeMl: 30, priceCents: 150_000 }),
          ],
        }),
        sub('Тонер')
      )
    )

    expect(summary).toBe(
      `B:Lab Perfect Balance Toner (Б Лаб / тонер 9:1) - тонер. Цена в Sululu - от 1 500 сом, ${DELIVERY}`
    )
    expect(summary).not.toMatch(/мл/u)
  })

  it('тона одного объёма по одной цене: объём есть, «от» нет', () => {
    const summary = plain(
      productSummary(
        product({
          variants: [
            variant({ volumeMl: 4, shade: '01 Nude', priceCents: 90_000 }),
            variant({ volumeMl: 4, shade: '05 Rose', priceCents: 90_000 }),
          ],
          priceCents: 90_000,
          volumeMl: null,
        }),
        sub('BB крем')
      )
    )

    expect(summary).toContain('- BB крем, 4 мл.')
    expect(summary).toContain('Цена в Sululu - 900 сом,')
  })

  it('без русских написаний скобок нет', () => {
    const summary = productSummary(
      product({ altNames: [], brandInfo: { name: 'B:Lab', slug: 'b-lab', altNames: [] } }),
      sub('Тонер')
    )

    expect(summary.startsWith('B:Lab Perfect Balance Toner - тонер, 150 мл.')).toBe(true)
    expect(summary).not.toContain('(')
  })

  it('без объёма и категории - одно предложение через двоеточие', () => {
    const summary = plain(
      productSummary(
        product({ volumeMl: null, variants: [variant({ volumeMl: null })], altNames: [] }),
        null
      )
    )

    expect(summary).toBe(
      `B:Lab Perfect Balance Toner (Б Лаб): цена в Sululu - 2 240 сом, ${DELIVERY}`
    )
  })

  it('раздел и категория верхнего уровня - не «что это»', () => {
    for (const name of ['Уход за лицом', 'Гаджеты', 'Наборы косметики', 'Anti-age']) {
      const summary = plain(productSummary(product(), { name, parentId: null }))

      expect(summary).toBe(
        `B:Lab Perfect Balance Toner (Б Лаб / тонер 9:1) - 150 мл. Цена в Sululu - 2 240 сом, ${DELIVERY}`
      )
    }
  })

  it('категория, которая уже есть в названии, не повторяется', () => {
    const summary = productSummary(product({ name: 'Крем для лица Cica' }), sub('Крем'))

    expect(summary).toMatch(/^B:Lab Крем для лица Cica \(Б Лаб \/ тонер 9:1\) - 150 мл\./u)
  })

  it('марка не повторяется, если название с неё начинается', () => {
    expect(productSummary(product({ name: 'B:Lab Perfect Balance Toner' }), null)).toMatch(
      /^B:Lab Perfect Balance Toner \(/u
    )
  })

  it('товар вне сбора - с оговоркой, а не «продаётся за N сом»', () => {
    const summary = plain(
      productSummary(
        product({ inStock: false, variants: [variant({ inStock: false })] }),
        sub('Тонер')
      )
    )

    expect(summary).toContain('Цена в Sululu - 2 240 сом (сейчас товара нет в сборе), доставка')
  })

  it('короткий дефис и ни слова сверх фактов владельца', () => {
    const summary = productSummary(product(), sub('Тонер'))

    expect(summary).not.toContain('—')
    expect(summary).not.toMatch(/Коре|самые низкие|дешевле|закупки|звон|телефон|рабоч/iu)
  })
})
