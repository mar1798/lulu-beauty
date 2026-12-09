import { describe, expect, it, vi } from 'vitest'
import {
  GUIDES_HUB,
  MIN_INDEXABLE_ARTICLE_CATEGORIES,
  MIN_INDEXABLE_ARTICLE_PRODUCTS,
  articleBreadcrumbs,
  articleMetaDescription,
  articlePath,
  articleTitle,
  hasIndexableArticles,
  isArticleIndexable,
  truncateAtWord,
} from './articlePages'
import { articleSitemapEntries } from './sitemap'

describe('индексация статьи', () => {
  it('минимум два живых товара и одна категория - правило плана', () => {
    expect(isArticleIndexable({ productCount: 2, categoryCount: 1 })).toBe(true)
    expect(isArticleIndexable({ productCount: 1, categoryCount: 3 })).toBe(false)
    expect(isArticleIndexable({ productCount: 5, categoryCount: 0 })).toBe(false)
  })

  it('совпадает с подсказкой формы в админке', async () => {
    const widget = await vi.importActual<{
      ARTICLE_MIN_PRODUCTS: number
      ARTICLE_MIN_CATEGORIES: number
    }>('../../../../packages/widgets/src/utils/articleBody')

    expect(widget.ARTICLE_MIN_PRODUCTS).toBe(MIN_INDEXABLE_ARTICLE_PRODUCTS)
    expect(widget.ARTICLE_MIN_CATEGORIES).toBe(MIN_INDEXABLE_ARTICLE_CATEGORIES)
  })

  it('оглавление индексируется, только когда есть хоть одна такая статья', () => {
    expect(hasIndexableArticles([])).toBe(false)
    expect(hasIndexableArticles([{ productCount: 1, categoryCount: 1 }])).toBe(false)
    expect(
      hasIndexableArticles([
        { productCount: 1, categoryCount: 1 },
        { productCount: 2, categoryCount: 1 },
      ])
    ).toBe(true)
  })
})

describe('карта сайта и статьи', () => {
  const thin = {
    slug: 'thin',
    updatedAt: '2026-12-09T06:00:00Z',
    productCount: 1,
    categoryCount: 1,
  }
  const full = {
    slug: 'full',
    updatedAt: '2026-12-10T06:00:00Z',
    productCount: 3,
    categoryCount: 2,
  }

  it('пусто, пока ни одна статья не индексируется - и без оглавления', () => {
    expect(articleSitemapEntries([])).toEqual([])
    expect(articleSitemapEntries([thin])).toEqual([])
  })

  it('оглавление и индексируемые статьи с lastmod из updatedAt', () => {
    expect(articleSitemapEntries([thin, full])).toEqual([
      { path: '/guides' },
      { path: '/guides/full', lastModified: '2026-12-10T06:00:00.000Z' },
    ])
  })

  it('нечитаемая дата не пишется', () => {
    expect(articleSitemapEntries([{ ...full, updatedAt: 'вчера' }])).toEqual([
      { path: '/guides' },
      { path: '/guides/full', lastModified: undefined },
    ])
  })
})

describe('тексты для поисковика', () => {
  it('режет по слову и ставит многоточие', () => {
    expect(truncateAtWord('Коротко', 60)).toBe('Коротко')
    expect(truncateAtWord('один два три', 9)).toBe('один два…')
    expect(truncateAtWord('один, два три', 10)).toBe('один, два…')
    expect(truncateAtWord('один, два три', 9)).toBe('один…')
    expect(truncateAtWord('Сверхдлинноеслово', 8)).toBe('Сверхдл…')
  })

  it('заголовок с именем магазина, пока влезает, и не длиннее 60', () => {
    expect(articleTitle({ title: 'SPF круглый год' })).toBe('SPF круглый год | Sululu')

    const long = 'Порядок нанесения уходовой косметики: полная схема для утра и вечера'
    const title = articleTitle({ title: long })

    expect(title.length).toBeLessThanOrEqual(60)
    expect(title.endsWith('…')).toBe(true)
    expect(long.startsWith(title.slice(0, -1))).toBe(true)
  })

  it('описание - вводка, не длиннее 160 и по слову', () => {
    const lead = 'Слово '.repeat(40).trim()
    const description = articleMetaDescription({ title: 'Т', lead })

    expect(description.length).toBeLessThanOrEqual(160)
    expect(description.endsWith('Слово…')).toBe(true)
    expect(articleMetaDescription({ title: 'Заголовок', lead: '  ' })).toBe('Заголовок')
  })

  it('оглавление укладывается в бюджет и не называет весь ассортимент корейским', () => {
    expect(GUIDES_HUB.title.length).toBeLessThanOrEqual(60)
    expect(GUIDES_HUB.description.length).toBeLessThanOrEqual(160)
    expect(`${GUIDES_HUB.title} ${GUIDES_HUB.description}`).not.toMatch(/коре/i)
    expect(GUIDES_HUB.description).not.toContain('—')
  })
})

describe('адреса и крошки', () => {
  it('«Главная / Статьи / {Заголовок}»', () => {
    expect(articlePath('spf')).toBe('/guides/spf')
    expect(articleBreadcrumbs({ title: 'SPF', slug: 'spf' })).toEqual([
      { name: 'Главная', path: '/' },
      { name: 'Статьи', path: '/guides' },
      { name: 'SPF', path: '/guides/spf' },
    ])
  })
})
