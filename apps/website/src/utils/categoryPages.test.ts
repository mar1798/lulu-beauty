import { describe, expect, it } from 'vitest'
import type { ICategory } from 'widgets/types'
import {
  categoryBreadcrumbs,
  categoryMetaDescription,
  categoryPath,
  categoryProductCounts,
  categorySection,
  categorySitemapPaths,
  categoryTitle,
  isCategoryIndexable,
  legacyCategoryRedirectPath,
  subcategoriesOf,
} from './categoryPages'

const category = (
  id: string,
  name: string,
  slug: string,
  parentId: string | null = null
): ICategory => ({ id, name, slug, sortOrder: 0, parentId })

/** Разделы и подкатегории каталога (имена и слаги - как в базе). */
const FACE = category('face', 'Уход за лицом', 'uhod-za-kozhey')
const CLEANSING = category('clean', 'Очищение кожи', 'ochischenie-kozhi')
const BODY = category('body', 'Уход за кожей тела', 'uhod-za-kozhey-tela')
const DECOR = category('decor', 'Декоративная косметика', 'dekorativnaya-kosmetika')
const SETS = category('sets', 'Наборы косметики', 'nabory-kosmetiki')
const ANTI_AGE = category('anti', 'Anti-age', 'anti-age')
const GADGETS = category('gadgets', 'Гаджеты', 'gadzhety')
const TONER = category('toner', 'Тонер', 'tonery', FACE.id)
const CREAM = category('cream', 'Крем', 'krema', FACE.id)
const SERUM = category('serum', 'Сыворотка', 'syvorotki', FACE.id)
const SPF = category('spf', 'SPF', 'solntsezaschitnye-sredstva-spf', FACE.id)
const MASKS = category('masks', 'Гидрогелевые маски', 'gidrogelevye-maski', FACE.id)
const FOAM = category('foam', 'Пенка для умывания', 'umyvashki', CLEANSING.id)
const OIL = category('oil', 'Гидрофильное масло', 'gidrofilnye-masla', CLEANSING.id)
const LOTION = category('lotion', 'Лосьон', 'loson', BODY.id)
const BB = category('bb', 'BB крем', 'bb-krem', DECOR.id)

const SECTIONS = [FACE, CLEANSING, BODY, DECOR, SETS, ANTI_AGE, GADGETS]
const SUBCATEGORIES = [TONER, CREAM, SERUM, SPF, MASKS, FOAM, OIL, LOTION, BB]
const CATEGORIES = [...SECTIONS, ...SUBCATEGORIES]

const products = (categoryId: string | null, count: number): { categoryId: string | null }[] =>
  Array.from({ length: count }, () => ({ categoryId }))

describe('адрес', () => {
  it('отдельный сегмент под `/catalog`, не пересекается с товаром', () => {
    expect(categoryPath('tonery')).toBe('/catalog/category/tonery')
  })
})

describe('дерево', () => {
  it('раздел подкатегории - только найденный раздел верхнего уровня', () => {
    expect(categorySection(TONER, CATEGORIES)).toBe(FACE)
    expect(categorySection(FACE, CATEGORIES)).toBeNull()
    // Раздел не нашёлся - категория считается разделом сама.
    expect(categorySection(category('x', 'X', 'x', 'missing'), CATEGORIES)).toBeNull()
  })

  it('подкатегории раздела - в порядке списка', () => {
    expect(subcategoriesOf(FACE, CATEGORIES)).toEqual([TONER, CREAM, SERUM, SPF, MASKS])
    expect(subcategoriesOf(TONER, CATEGORIES)).toEqual([])
  })

  it('товары раздела считаются вместе с подкатегориями, как фильтр `category=`', () => {
    const counts = categoryProductCounts(CATEGORIES, [
      ...products(FACE.id, 2),
      ...products(TONER.id, 3),
      ...products(CREAM.id, 1),
      ...products(null, 4),
    ])

    expect(counts.get(FACE.slug)).toBe(6)
    expect(counts.get(TONER.slug)).toBe(3)
    expect(counts.get(CREAM.slug)).toBe(1)
    expect(counts.get(SETS.slug)).toBe(0)
  })
})

describe('индексация', () => {
  it('с двух видимых товаров, текст не нужен', () => {
    expect(isCategoryIndexable(2)).toBe(true)
    expect(isCategoryIndexable(1)).toBe(false)
    expect(isCategoryIndexable(0)).toBe(false)
  })

  it('в карте сайта - только индексируемые категории', () => {
    expect(
      categorySitemapPaths(CATEGORIES, [
        ...products(TONER.id, 2),
        ...products(CREAM.id, 1),
        ...products(BB.id, 1),
      ])
    ).toEqual(['/catalog/category/uhod-za-kozhey', '/catalog/category/tonery'])
  })
})

describe('переадресация старого `?category=`', () => {
  const redirect = (query: string): string | null =>
    legacyCategoryRedirectPath(new URLSearchParams(query))

  it('категория единственным параметром - на её страницу', () => {
    expect(redirect('category=tonery')).toBe('/catalog/category/tonery')
  })

  it('с другими фильтрами - остаётся витриной', () => {
    expect(redirect('category=tonery&brand=Anua')).toBeNull()
    expect(redirect('category=tonery&page=2')).toBeNull()
    expect(redirect('sort=new&category=tonery')).toBeNull()
    expect(redirect('category=tonery&category=krema')).toBeNull()
  })

  it('без категории или с тем, что слагом быть не может, - не трогаем', () => {
    expect(redirect('')).toBeNull()
    expect(redirect('brand=Anua')).toBeNull()
    expect(redirect('category=')).toBeNull()
    expect(redirect('category=../admin')).toBeNull()
    expect(redirect('category=Tonery')).toBeNull()
  })
})

describe('крошки', () => {
  it('подкатегория - «Главная / Каталог / Раздел / Подкатегория»', () => {
    expect(categoryBreadcrumbs(TONER, FACE)).toEqual([
      { name: 'Главная', path: '/' },
      { name: 'Каталог', path: '/catalog' },
      { name: 'Уход за лицом', path: '/catalog/category/uhod-za-kozhey' },
      { name: 'Тонер', path: '/catalog/category/tonery' },
    ])
  })

  it('раздел - без лишнего звена', () => {
    expect(categoryBreadcrumbs(FACE, null).map(item => item.name)).toEqual([
      'Главная',
      'Каталог',
      'Уход за лицом',
    ])
  })
})

describe('мета', () => {
  const pages = [
    ...SECTIONS.map(item => ({ item, section: null })),
    ...SUBCATEGORIES.map(item => ({ item, section: categorySection(item, CATEGORIES) })),
  ]

  it('`<title>` до 60 знаков, имя категории целиком, раздел в скобках', () => {
    for (const { item, section } of pages) {
      const title = categoryTitle(item, section)

      expect(title.length).toBeLessThanOrEqual(60)
      expect(title).toContain(item.name)
    }

    expect(categoryTitle(CREAM, FACE)).toBe('Крем (Уход за лицом) - купить в Бишкеке | Sululu')
    expect(categoryTitle(FACE, null)).toBe('Уход за лицом - купить в Бишкеке | Sululu')
  })

  it('описание 140-160 знаков, с выгодными ценами и доставкой, без сравнений', () => {
    for (const { item, section } of pages) {
      for (const count of [1, 3, 12, 115]) {
        const description = categoryMetaDescription(item, section, count)

        expect(description.length).toBeGreaterThanOrEqual(140)
        expect(description.length).toBeLessThanOrEqual(160)
        expect(description).toContain('по выгодным ценам')
        expect(description).toContain('Доставка по Бишкеку')
        expect(description).not.toMatch(/дешевле|самые низкие|закупки|без наценки|—/u)
      }
    }
  })

  /*
    Фикстура выше - не живой список, и новая категория может оказаться короче
    или длиннее любой из них. Нижняя граница держится устройством лесенки:
    хвост с заявкой и доставкой уже длиннее 140, а короче его вариант берётся,
    только когда длинный не влез в 160. Верхняя - до имени в 49 знаков; имена в каталоге сейчас
    вдвое короче («Декоративная косметика» - 22).
  */
  it('описание 140-160 знаков для любого имени до 49 знаков, с разделом и без', () => {
    const named = (length: number, parentId: string | null = null): ICategory =>
      category(`len-${length}`, 'к'.repeat(length), `len-${length}`, parentId)

    for (let length = 1; length <= 49; length += 1) {
      for (const section of [null, named(5), named(30)]) {
        for (const count of [1, 2, 5, 21, 999]) {
          const description = categoryMetaDescription(named(length, 'x'), section, count)

          expect(description.length).toBeGreaterThanOrEqual(140)
          expect(description.length).toBeLessThanOrEqual(160)
        }
      }
    }
  })

  it('число товаров - словом в нужной форме', () => {
    expect(categoryMetaDescription(TONER, FACE, 3)).toContain('3 товара в каталоге')
  })
})
