import { describe, expect, it, vi } from 'vitest'
import type { IProduct, IProductVariant } from 'widgets/types'
import { productDescription, productTitle } from './seo'

/*
  Баррели `widgets/atoms` и `widgets/utils` тянут за собой стили vanilla-extract,
  а в тестах сайта плагина для них нет. `vi.mock` поднимается над импортами,
  так что `./seo` получает уже подменённые модули. Поэтому `utils` подменяются теми же
  самыми модулями напрямую, а `formatPrice` — его формулой: число по-русски и
  «сом» (`atoms/price/Price.tsx`).
*/
vi.mock('widgets/atoms', () => ({
  formatPrice: (priceCents: number): string =>
    `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(priceCents / 100)} сом`,
}))

vi.mock('widgets/utils', async () => ({
  ...(await vi.importActual<object>('../../../../packages/widgets/src/utils/variants')),
  ...(await vi.importActual<object>('../../../../packages/widgets/src/utils/volume')),
}))

/** Неразрывный пробел, которым `Intl` делит разряды: «2 240». */
const NBSP = ' '

const variant = (overrides: Partial<IProductVariant> = {}): IProductVariant => ({
  id: `v-${Math.random()}`,
  volumeMl: 150,
  priceCents: 224_000,
  inStock: true,
  ...overrides,
})

const product = (overrides: Partial<IProduct> = {}): IProduct => ({
  id: 'p-1',
  name: 'B:Lab 9:1 Perfect Balance Rice Adlay Ferment Milky Essence Toner',
  slug: 'b-lab-toner',
  description: null,
  descriptionHtml: null,
  brand: 'B:Lab',
  searchName: null,
  priceCents: 224_000,
  volumeMl: 150,
  categoryId: null,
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

const price = `2${NBSP}240 сом`

describe('productTitle', () => {
  it('короткому названию отдаёт цену и гео, магазин выпадает первым', () => {
    const title = productTitle(product({ searchName: 'Тонер B:Lab Perfect Balance' }))

    expect(title).toBe(`Тонер B:Lab Perfect Balance - ${price}, купить в Бишкеке`)
    expect(title.length).toBeLessThanOrEqual(60)
  })

  it('за магазином уходит «купить в Бишкеке», цена остаётся', () => {
    // Пример из плана (SEO_PLAN.md, 8.1): с гео он вышел бы на 61 знак.
    const title = productTitle(product({ searchName: 'Тонер B:Lab 9:1 Perfect Balance' }))

    expect(title).toBe(`Тонер B:Lab 9:1 Perfect Balance - ${price}`)
  })

  it('короткое название целиком, с магазином, когда всё помещается', () => {
    expect(productTitle(product({ searchName: 'Тонер B:Lab' }))).toBe(
      `Тонер B:Lab - ${price}, купить в Бишкеке | Sululu`
    )
  })

  it('к короткому названию объём не дописывает: его пишет владелец', () => {
    expect(
      productTitle(product({ name: 'Крем', brand: 'Lulu', searchName: 'Крем' }))
    ).not.toContain('150 мл')
  })

  it('без короткого названия берёт марку с названием и объём, пока помещаются', () => {
    expect(productTitle(product({ name: 'Крем', brand: 'Lulu' }))).toBe(
      `Lulu Крем, 150 мл - ${price}, купить в Бишкеке | Sululu`
    )
  })

  it('объём уходит раньше «купить в Бишкеке»', () => {
    expect(productTitle(product({ name: 'Madeca Cream', brand: 'Centellian24' }))).toBe(
      `Centellian24 Madeca Cream - ${price}, купить в Бишкеке`
    )
    expect(
      productTitle(product({ name: 'Madeca Cream Time Reverse', brand: 'Centellian24' }))
    ).toBe(`Centellian24 Madeca Cream Time Reverse - ${price}`)
  })

  it('длинному корейскому названию оставляет цену, а не гео', () => {
    // Так выглядел топовый товар на проде без цены вовсе (SEO_AUDIT.md, A.8).
    const title = productTitle(product())

    expect(title).toBe(
      `B:Lab 9:1 Perfect Balance Rice Adlay Ferment Milky Essence Toner - ${price}`
    )
    expect(title).not.toContain('купить')
  })

  it('пустое и пробельное короткое название - как будто его нет', () => {
    expect(productTitle(product({ searchName: '   ' }))).toBe(productTitle(product()))
    expect(productTitle(product({ searchName: '' }))).toBe(productTitle(product()))
  })

  it('у вариантов разной цены пишет «от» с самой низкой', () => {
    const title = productTitle(
      product({
        searchName: 'Тонер B:Lab',
        volumeMl: null,
        priceCents: 150_000,
        variants: [
          variant({ volumeMl: 50, priceCents: 150_000 }),
          variant({ volumeMl: 150, priceCents: 224_000 }),
        ],
      })
    )

    expect(title).toBe(`Тонер B:Lab - от 1${NBSP}500 сом, купить в Бишкеке | Sululu`)
  })

  it('без короткого названия у нескольких объёмов перечисляет их', () => {
    const title = productTitle(
      product({
        name: 'Крем',
        brand: 'Lulu',
        volumeMl: null,
        priceCents: 150_000,
        variants: [
          variant({ volumeMl: 30, priceCents: 150_000 }),
          variant({ volumeMl: 50, priceCents: 224_000 }),
        ],
      })
    )

    expect(title).toBe(`Lulu Крем, 30 / 50 мл - от 1${NBSP}500 сом, купить в Бишкеке`)
  })

  it('тона одного объёма цену не делят: без «от»', () => {
    const title = productTitle(
      product({
        name: 'Помада',
        brand: 'Lulu',
        variants: [variant({ shade: '01 Nude' }), variant({ shade: '05 Rose' })],
      })
    )

    expect(title).toContain(`- ${price},`)
    expect(title).not.toContain('от ')
  })
})

describe('productDescription', () => {
  it('не повторяет название, если описание владельца с него начинается', () => {
    const description = productDescription(
      product({
        description:
          'B:Lab 9:1 Perfect Balance Rice Adlay Ferment Milky Essence Toner - молочный тонер с рисом. Второе предложение.',
      })
    )

    expect(description).toBe(
      `Выгодная цена - ${price}. B:Lab 9:1 Perfect Balance Rice Adlay Ferment Milky Essence Toner - молочный тонер с рисом.`
    )
    expect(description.match(/Perfect Balance/gu)).toHaveLength(1)
  })

  it('сравнивает без регистра и пунктуации, с маркой и без', () => {
    const description = productDescription(
      product({
        name: 'Perfect Balance Toner',
        brand: 'B:Lab',
        description: 'perfect balance toner: увлажняет. Остальное.',
      })
    )

    expect(description.startsWith(`B:Lab по выгодной цене - ${price}.`)).toBe(true)
  })

  it('совпало название без марки - марку пишет сам', () => {
    const description = productDescription(
      product({
        name: 'Panthenol Pull-up Cream',
        brand: 'Dr.Plinus',
        description: 'Panthenol Pull-up Cream успокаивает кожу. Остальное.',
      })
    )

    expect(description).toBe(
      `Dr.Plinus по выгодной цене - ${price}. Panthenol Pull-up Cream успокаивает кожу. Доставка по Бишкеку и Кыргызстану, заявка через Telegram.`
    )
  })

  it('точка в марке не обрывает название в описании', () => {
    const description = productDescription(
      product({
        name: '345 Relief Cream',
        brand: 'Dr. Althea',
        description: 'Dr. Althea 345 Relief Cream успокаивает кожу. Второе предложение.',
      })
    )

    expect(description).toBe(
      `Выгодная цена - ${price}. Dr. Althea 345 Relief Cream успокаивает кожу. Доставка по Бишкеку и Кыргызстану, заявка через Telegram.`
    )
  })

  it('узнаёт и короткое название', () => {
    const description = productDescription(
      product({
        searchName: 'Тонер B:Lab 9:1',
        description: 'Тонер B:Lab 9:1 выравнивает тон.',
      })
    )

    expect(description.startsWith('Выгодная цена')).toBe(true)
  })

  it('слово, которое только начинается с названия, повтором не считает', () => {
    const description = productDescription(
      product({ name: 'Тонер', brand: 'Lulu', description: 'Тонеры этой линейки мягкие.' })
    )

    expect(description).toBe(
      `Lulu Тонер по выгодной цене - ${price}. Тонеры этой линейки мягкие. Доставка по Бишкеку и Кыргызстану, заявка через Telegram.`
    )
  })

  it('без описания владельца - марка, название и цена', () => {
    expect(productDescription(product({ name: 'Крем', brand: 'Lulu' }))).toBe(
      `Lulu Крем по выгодной цене - ${price}. Доставка по Бишкеку и Кыргызстану, заявка через Telegram.`
    )
  })

  it('держит 160 знаков и режет по слову', () => {
    const description = productDescription(
      product({
        description: `B:Lab 9:1 Perfect Balance Rice Adlay Ferment Milky Essence Toner ${'очень '.repeat(40)}длинный.`,
      })
    )

    expect(description.length).toBeLessThanOrEqual(160)
    expect(description.endsWith('…')).toBe(true)
    expect(description.startsWith('Выгодная цена')).toBe(true)
  })
})
