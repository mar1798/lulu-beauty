import { describe, expect, it } from 'vitest'
import { ABOUT_PAGE, CONTACTS_PAGE, DELIVERY_PAGE, INFO_PAGES, infoBreadcrumbs } from './infoPages'

describe('справочные страницы', () => {
  it.each(INFO_PAGES.map(page => [page.path, page]))(
    '%s укладывается в бюджет: title до 60, описание 140-160',
    (_path, page) => {
      expect(page.title.length).toBeLessThanOrEqual(60)
      expect(page.description.length).toBeGreaterThanOrEqual(140)
      expect(page.description.length).toBeLessThanOrEqual(160)
    }
  )

  it('в текстах короткий дефис, а не длинное тире', () => {
    for (const page of INFO_PAGES) {
      expect(`${page.name} ${page.title} ${page.description}`).not.toContain('—')
    }
  })

  it('Казахстан виден уже в заголовке и описании доставки', () => {
    // Пятая часть показов - из Казахстана: человек должен понять это из выдачи.
    expect(DELIVERY_PAGE.title).toContain('Казахстан')
    expect(DELIVERY_PAGE.description).toContain('Казахстан')
  })

  it('пути уникальны и без query', () => {
    const paths = INFO_PAGES.map(page => page.path)

    expect(new Set(paths).size).toBe(paths.length)
    expect(paths.every(path => /^\/[a-z]+$/.test(path))).toBe(true)
  })

  it('крошки - «Главная» и сама страница', () => {
    expect(infoBreadcrumbs(ABOUT_PAGE)).toEqual([
      { name: 'Главная', path: '/' },
      { name: 'О магазине', path: '/about' },
    ])
    expect(infoBreadcrumbs(CONTACTS_PAGE).at(-1)).toEqual({ name: 'Контакты', path: '/contacts' })
  })
})
