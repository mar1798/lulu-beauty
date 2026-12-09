/**
 * Сборка XML карты сайта — чистая функция, отдельно от `pages/sitemap.xml.ts`,
 * чтобы её можно было проверить тестом (`sitemap.test.ts`): страница сама
 * ходит в API и пишет в `res`.
 */

import {
  GUIDES_PATH,
  articlePath,
  hasIndexableArticles,
  isArticleIndexable,
} from '@/utils/articlePages'
import { BRANDS_PATH, brandPath, isListedBrandIndexable } from '@/utils/brandPages'
import { INFO_PAGES } from '@/utils/infoPages'

/** Адрес в карте: путь и, если он известен, момент последней правки и главное фото. */
export interface ISitemapEntry {
  path: string
  lastModified?: string
  /**
   * Главное фото страницы — для поиска по картинкам и Google Lens
   * (`SEO_PLAN.md`, 8.4). Абсолютный адрес из API (`PUBLIC_FILES_BASE_URL`)
   * или путь от корня сайта; путь достраивается адресом сайта.
   */
  image?: string
}

/**
 * Статические публичные адреса. Приватное (корзина, заявки, вход) закрыто в `robots.txt`.
 *
 * Политика обработки данных здесь наравне с витриной: на неё ссылается бот в первом
 * сообщении, её ищут поиском по названию магазина, и закрывать её от индексации значило
 * бы прятать документ, который существует ровно затем, чтобы его нашли. Справочные
 * страницы (доставка, о магазине, контакты) — ответы ровно на те вопросы, с которыми
 * приходят из поиска (`SEO_PLAN.md`, фаза 5).
 *
 * `lastmod` ни у одной нет: у главной и каталога честной даты правки не существует (они
 * собраны из всего каталога), а у статических страниц машинной даты нет — дата сборки
 * была бы выдумкой.
 */
export const STATIC_SITEMAP_ENTRIES: readonly ISitemapEntry[] = [
  { path: '/' },
  { path: '/catalog' },
  // Оглавление брендов (`SEO_PLAN.md`, 3.2) индексируется всегда; страницы самих
  // брендов - только с текстом владельца (`brandSitemapEntries`).
  { path: BRANDS_PATH },
  ...INFO_PAGES.map(page => ({ path: page.path })),
  { path: '/privacy' },
]

/**
 * Страницы брендов, которые можно индексировать: с текстом владельца и хотя бы
 * двумя товарами. Остальные отдают `noindex, follow` - звать краулер на них из
 * карты значило бы противоречить самой странице. `lastmod` нет: даты правки
 * бренда публичная ручка не отдаёт.
 */
export function brandSitemapEntries(
  brands: readonly { slug: string; hasDescription: boolean; productCount: number }[]
): ISitemapEntry[] {
  return brands.filter(isListedBrandIndexable).map(brand => ({ path: brandPath(brand.slug) }))
}

/**
 * Статьи (`/guides`, фаза 7): индексируемые - опубликованные, с двумя живыми
 * товарами и категорией (`isArticleIndexable`), - с `lastmod` из `updatedAt`:
 * у статьи, в отличие от бренда, честная дата правки есть, и пустое
 * сохранение её не двигает. Оглавление `/guides` встаёт в карту, только когда
 * есть хоть одна такая статья: пустое оглавление отдаёт `noindex, follow`, и
 * звать на него краулер значило бы противоречить самой странице.
 */
export function articleSitemapEntries(
  articles: readonly {
    slug: string
    updatedAt: string
    productCount: number
    categoryCount: number
  }[]
): ISitemapEntry[] {
  if (!hasIndexableArticles(articles)) {
    return []
  }

  return [
    { path: GUIDES_PATH },
    ...articles.filter(isArticleIndexable).map(article => {
      const updated = new Date(article.updatedAt)

      return {
        path: articlePath(article.slug),
        lastModified: Number.isNaN(updated.getTime()) ? undefined : updated.toISOString(),
      }
    }),
  ]
}

const SITEMAP_NAMESPACE = 'http://www.sitemaps.org/schemas/sitemap/0.9'

/** Пространство имён расширения Google для картинок в карте сайта. */
const IMAGE_NAMESPACE = 'http://www.google.com/schemas/sitemap-image/1.1'

const XML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
}

/** Слаги совпадают с `^[a-z0-9-]+$`, но адрес сайта и фото приходят извне. */
export function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, character => XML_ESCAPES[character] ?? character)
}

/**
 * Адрес фото как его пишет карта: абсолютный оставляем как есть, путь от
 * корня достраиваем адресом сайта. Пустой и прочий мусор — `null`: в карте
 * адрес обязан быть абсолютным, относительный Google просто отбросит.
 */
export function absoluteImageUrl(siteUrl: string, url: string | undefined): string | null {
  if (url === undefined || url === '') {
    return null
  }

  if (/^https?:\/\//i.test(url)) {
    return url
  }

  return url.startsWith('/') ? `${siteUrl}${url}` : null
}

/**
 * Карта целиком. У товара, у которого есть фото, — один `<image:image>` с
 * главным фото: остальные фото галереи — ракурсы той же банки, а главное —
 * то, что уже стоит в каталоге, в `og:image` и первым в JSON-LD.
 * `<image:title>`/`<image:caption>` не пишутся: Google перестал их читать в
 * 2022 году, подпись фото живёт в `alt` на самой странице.
 */
export function buildSitemap(siteUrl: string, entries: readonly ISitemapEntry[]): string {
  const urls = entries
    .map(entry => {
      const loc = `<loc>${escapeXml(`${siteUrl}${entry.path}`)}</loc>`
      const lastmod =
        entry.lastModified === undefined
          ? ''
          : `<lastmod>${escapeXml(entry.lastModified)}</lastmod>`
      const imageUrl = absoluteImageUrl(siteUrl, entry.image)
      const image =
        imageUrl === null
          ? ''
          : `<image:image><image:loc>${escapeXml(imageUrl)}</image:loc></image:image>`

      return `  <url>${loc}${lastmod}${image}</url>`
    })
    .join('\n')

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<urlset xmlns="${SITEMAP_NAMESPACE}" xmlns:image="${IMAGE_NAMESPACE}">`,
    urls,
    '</urlset>',
    '',
  ].join('\n')
}
