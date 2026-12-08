import { describe, expect, it } from 'vitest'
import {
  BRANDS_HUB,
  brandBreadcrumbs,
  brandHeading,
  brandMetaDescription,
  brandSpellingLine,
  brandTitle,
  descriptionParagraphs,
  isBrandIndexable,
  isListedBrandIndexable,
  productCountLabel,
} from './brandPages'

/** Бренды со спросом в Search Console (`SEO_PLAN.md`, 3.2) с правдоподобными написаниями. */
const BRANDS = [
  { name: 'B:Lab', slug: 'b-lab', altNames: ['Б Лаб', 'Би Лаб'], productCount: 3 },
  { name: 'POM7', slug: 'pom7', altNames: ['Пом 7'], productCount: 1 },
  { name: 'Sen Sulu', slug: 'sen-sulu', altNames: ['Сен Сулу'], productCount: 5 },
  { name: 'Centellian24', slug: 'centellian24', altNames: [], productCount: 2 },
  { name: 'Dr.Althea', slug: 'dr-althea', altNames: ['Доктор Алтея'], productCount: 4 },
  { name: 'Celimax', slug: 'celimax', altNames: ['Селимакс'], productCount: 12 },
  { name: 'Anua', slug: 'anua', altNames: ['Ануа'], productCount: 21 },
  { name: 'SKIN1004', slug: 'skin1004', altNames: [], productCount: 7 },
  {
    name: 'Beauty of Joseon',
    slug: 'beauty-of-joseon',
    altNames: ['Бьюти оф Джосон', 'Бьюти оф Чосон', 'Бьюти оф Чусон'],
    productCount: 11,
  },
]

describe('индексация страницы бренда', () => {
  it('только с текстом владельца и хотя бы двумя товарами', () => {
    expect(isBrandIndexable({ description: 'Текст.', productCount: 2 })).toBe(true)
    expect(isBrandIndexable({ description: 'Текст.', productCount: 1 })).toBe(false)
    expect(isBrandIndexable({ description: null, productCount: 10 })).toBe(false)
    expect(isBrandIndexable({ description: '  \n ', productCount: 10 })).toBe(false)
  })

  it('то же правило по элементу списка - для карты сайта', () => {
    expect(isListedBrandIndexable({ hasDescription: true, productCount: 2 })).toBe(true)
    expect(isListedBrandIndexable({ hasDescription: true, productCount: 1 })).toBe(false)
    expect(isListedBrandIndexable({ hasDescription: false, productCount: 5 })).toBe(false)
  })
})

describe('видимые тексты', () => {
  it('H1 - «{Бренд} в Бишкеке»', () => {
    expect(brandHeading({ name: 'B:Lab' })).toBe('B:Lab в Бишкеке')
  })

  it('строка написаний - «B:Lab (Б Лаб, Би Лаб)», без написаний строки нет', () => {
    expect(brandSpellingLine(BRANDS[0])).toBe('B:Lab (Б Лаб, Би Лаб)')
    expect(brandSpellingLine(BRANDS[3])).toBeNull()
  })

  it('текст владельца - абзацами, без пустых', () => {
    expect(descriptionParagraphs('Первый\nабзац.\n\n\n  Второй.  \n')).toEqual([
      'Первый абзац.',
      'Второй.',
    ])
    expect(descriptionParagraphs(null)).toEqual([])
  })

  it('склоняет число товаров', () => {
    expect([1, 3, 5, 21, 12].map(productCountLabel)).toEqual([
      '1 товар',
      '3 товара',
      '5 товаров',
      '21 товар',
      '12 товаров',
    ])
  })

  it('крошки - Главная / Бренды / {Бренд}', () => {
    expect(brandBreadcrumbs(BRANDS[0])).toEqual([
      { name: 'Главная', path: '/' },
      { name: 'Бренды', path: '/brands' },
      { name: 'B:Lab', path: '/brands/b-lab' },
    ])
  })
})

describe('тексты для поисковика', () => {
  it.each(BRANDS)('$name: заголовок до 60 знаков, с русским написанием, где влезает', brand => {
    const title = brandTitle(brand)

    expect(title.length).toBeLessThanOrEqual(60)
    expect(title.startsWith(brand.name)).toBe(true)
    expect(title).toContain('Бишкек')

    if (brand.altNames.length > 0) {
      expect(title).toContain(`(${brand.altNames[0]})`)
    }
  })

  it.each(BRANDS)('$name: описание 140-160 знаков', brand => {
    const description = brandMetaDescription(brand)

    expect(description.length).toBeLessThanOrEqual(160)
    expect(description.length).toBeGreaterThanOrEqual(140)
    expect(description).toContain('Казахстан')
    expect(description).toContain('выгодным ценам')
  })

  it('описание показывает все написания, когда они помещаются', () => {
    expect(brandMetaDescription(BRANDS[0])).toContain('B:Lab (Б Лаб, Би Лаб)')
  })

  it('оглавление укладывается в бюджет', () => {
    expect(BRANDS_HUB.title.length).toBeLessThanOrEqual(60)
    expect(BRANDS_HUB.description.length).toBeLessThanOrEqual(160)
    expect(BRANDS_HUB.description.length).toBeGreaterThanOrEqual(140)
  })

  it('ни сравнений цен, ни длинного тире', () => {
    const texts = [
      BRANDS_HUB.title,
      BRANDS_HUB.description,
      ...BRANDS.flatMap(brand => [brandTitle(brand), brandMetaDescription(brand)]),
    ].join('\n')

    expect(texts).not.toMatch(/дешевле|самые низкие|без наценки|закупк|звон|—/iu)
  })
})
