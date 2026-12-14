import { describe, expect, it } from 'vitest'
import {
  absoluteImageUrl,
  brandSitemapEntries,
  buildSitemap,
  certificateSitemapEntries,
  STATIC_SITEMAP_ENTRIES,
} from './sitemap'

const SITE = 'https://sululu.store'
const IMAGE_NS = 'http://www.google.com/schemas/sitemap-image/1.1'

const parse = (xml: string): Document => new DOMParser().parseFromString(xml, 'application/xml')

describe('карта сайта', () => {
  it('объявляет пространство имён картинок и пишет главное фото товара', () => {
    const xml = buildSitemap(SITE, [
      { path: '/' },
      {
        path: '/catalog/krem',
        lastModified: '2026-12-08T10:00:00.000Z',
        image: 'https://sululu.store/files/abc.webp',
      },
    ])
    const document = parse(xml)

    expect(document.getElementsByTagName('parsererror')).toHaveLength(0)
    expect(document.documentElement.getAttribute('xmlns:image')).toBe(IMAGE_NS)

    const urls = document.getElementsByTagName('url')
    expect(urls).toHaveLength(2)
    // У главной фото нет — и тега нет.
    expect(urls[0].getElementsByTagNameNS(IMAGE_NS, 'image')).toHaveLength(0)

    const images = urls[1].getElementsByTagNameNS(IMAGE_NS, 'image')
    expect(images).toHaveLength(1)
    expect(images[0].getElementsByTagNameNS(IMAGE_NS, 'loc')[0].textContent).toBe(
      'https://sululu.store/files/abc.webp'
    )
    expect(urls[1].getElementsByTagName('lastmod')[0].textContent).toBe('2026-12-08T10:00:00.000Z')
  })

  it('экранирует адрес фото', () => {
    const xml = buildSitemap(SITE, [
      { path: '/catalog/a', image: 'https://x/files/a.webp?v=1&w=2' },
    ])

    expect(xml).toContain('<image:loc>https://x/files/a.webp?v=1&amp;w=2</image:loc>')
    expect(parse(xml).getElementsByTagName('parsererror')).toHaveLength(0)
  })

  it('путь от корня достраивает адресом сайта, относительный и пустой отбрасывает', () => {
    expect(absoluteImageUrl(SITE, '/files/a.webp')).toBe('https://sululu.store/files/a.webp')
    expect(absoluteImageUrl(SITE, 'files/a.webp')).toBeNull()
    expect(absoluteImageUrl(SITE, '')).toBeNull()
    expect(absoluteImageUrl(SITE, undefined)).toBeNull()
  })
})

describe('статические адреса карты', () => {
  it('включают справочные страницы фазы 5 рядом с витриной и политикой', () => {
    const paths = STATIC_SITEMAP_ENTRIES.map(entry => entry.path)

    expect(paths).toEqual([
      '/',
      '/catalog',
      '/brands',
      '/delivery',
      '/about',
      '/contacts',
      '/privacy',
    ])
  })

  it('не выдумывают lastmod статическим страницам', () => {
    // Машинной даты правки у статики нет, а дата сборки была бы ложью.
    expect(STATIC_SITEMAP_ENTRIES.every(entry => entry.lastModified === undefined)).toBe(true)
  })

  it('справочные страницы попадают в XML абсолютными адресами', () => {
    const xml = buildSitemap(SITE, STATIC_SITEMAP_ENTRIES)

    expect(xml).toContain('<loc>https://sululu.store/delivery</loc>')
    expect(xml).toContain('<loc>https://sululu.store/about</loc>')
    expect(xml).toContain('<loc>https://sululu.store/contacts</loc>')
  })
})

describe('страницы брендов в карте сайта', () => {
  it('только с текстом владельца и хотя бы двумя товарами', () => {
    expect(
      brandSitemapEntries([
        { slug: 'b-lab', hasDescription: true, productCount: 3 },
        { slug: 'pom7', hasDescription: true, productCount: 1 },
        { slug: 'anua', hasDescription: false, productCount: 20 },
      ])
    ).toEqual([{ path: '/brands/b-lab' }])
  })
})

describe('витрина сертификатов в карте сайта', () => {
  const design = (
    slug: string,
    urls: [string, boolean][]
  ): { slug: string; images: { url: string; isPrimary: boolean }[] } => ({
    slug,
    images: urls.map(([url, isPrimary]) => ({ url, isPrimary })),
  })

  it('пока дизайнов нет (витрина выключена или пуста) - записей нет', () => {
    expect(certificateSitemapEntries([])).toEqual([])
  })

  it('список и страница каждого дизайна, без lastmod, с главным фото', () => {
    expect(
      certificateSitemapEntries([
        design('sert-rose', [
          ['https://x/a.webp', false],
          ['https://x/b.webp', true],
        ]),
        design('sert-plain', []),
      ])
    ).toEqual([
      { path: '/certificates' },
      { path: '/catalog/sert-rose', image: 'https://x/b.webp' },
      { path: '/catalog/sert-plain', image: undefined },
    ])
  })
})
