import type { GetServerSideProps } from 'next'
import type { IProduct } from 'widgets/types'
import { listBrandPages, listCategories, listProducts } from '@/services/endpoints/catalog'
import { listCertificates } from '@/services/endpoints/certificates'
import { listPublicPromotions } from '@/services/endpoints/promotions'
import {
  brandSitemapEntries,
  buildSitemap,
  certificateSitemapEntries,
  STATIC_SITEMAP_ENTRIES,
  type ISitemapEntry,
} from '@/utils/sitemap'
import { categorySitemapPaths } from '@/utils/categoryPages'
import { publicConfig } from '@/сonfig'

/**
 * Карта сайта.
 *
 * Отдаётся из `getServerSideProps`, а не лежит в `public`: каталог меняется
 * импортом xlsx и перед каждым сбором, и статический файл устаревал бы молча.
 * Компонент здесь формальность — ответ дописан в `res` и закрыт до того, как
 * Next дойдёт до рендера.
 *
 * В карте только те адреса, которые **существуют сейчас**: статические страницы
 * (`STATIC_SITEMAP_ENTRIES` — главная, каталог, справочные, политика) и страница
 * каждого товара. Оглавление брендов `/brands` стоит среди статики, а страницы
 * брендов - только индексируемые (с текстом владельца и хотя бы двумя
 * товарами, `utils/brandPages.ts`). Страницы категорий (`/catalog/category/<slug>`,
 * 3.1 плана) - тоже только индексируемые: с двумя и больше товарами, у раздела -
 * вместе с подкатегориями. Число товаров считается по тому же обходу каталога,
 * что даёт адреса товаров, - отдельных запросов на категорию нет.
 *
 * Товар, которого нет в текущем сборе, из карты **не исчезает**: его страница
 * жива и отвечает 200, а вычеркнуть адрес из карты — сказать поисковику, что
 * его больше нет (`SEO_PLAN.md`, задача 2.4). Уходят из неё только снятые
 * товары, которых нет и в самом каталоге.
 *
 * Витрина сертификатов (`/certificates` и страницы дизайнов) - только пока она включена
 * на API; дизайны не идут через `GET /products`, поэтому берутся из `GET /certificates`.
 *
 * Страницы идущих акций (`/promotions/<slug>`) стоят между статикой и товарами.
 *
 * `<lastmod>` берётся из `updatedAt` товара — значения из базы, а не из даты
 * сборки: выдуманному `lastmod` Google перестаёт верить сразу по всей карте.
 * У главной и каталога его нет: их содержимое собирается из всего каталога
 * сразу, и честной даты правки у них попросту не существует. `<changefreq>` и
 * `<priority>` не пишутся вовсе — поисковик игнорирует их с 2023 года.
 *
 * У товара с фотографией — `<image:image>` с главным фото (`SEO_PLAN.md`, 8.4):
 * основной путь к магазину — поиск по фото, и карта сообщает поисковику, какая
 * картинка принадлежит какой странице. Сборка XML — `utils/sitemap.ts`.
 */

/** Потолок публичной ручки (`page_size` ≤ 100) — больше за запрос не отдадут. */
const PAGE_SIZE = 100

/**
 * Предохранитель от бесконечного цикла: если `total` вдруг разойдётся с тем,
 * что реально приходит, обход остановится сам. 50 страниц — 5000 товаров,
 * на два порядка больше нынешнего каталога.
 */
const MAX_PAGES = 50

const SERVICE_UNAVAILABLE = 503

/** Час — столько же, сколько живёт ISR-кеш витрины; карту незачем собирать чаще. */
const CACHE_CONTROL = 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400'

/**
 * `updatedAt` в виде, который понимает формат карты сайта (W3C Datetime).
 * Значение приходит из API строкой; нечитаемую дату лучше не писать вовсе,
 * чем писать наугад.
 */
function lastModified(updatedAt: string): string | undefined {
  const parsed = new Date(updatedAt)

  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString()
}

/** Все живые товары каталога, страница за страницей. */
async function collectProducts(): Promise<IProduct[]> {
  const products: IProduct[] = []

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    // Последовательно, а не пачкой: сколько всего страниц, известно только из
    // первого ответа.
    const chunk = await listProducts({ page, pageSize: PAGE_SIZE })

    products.push(...chunk.items)

    if (chunk.items.length === 0 || products.length >= chunk.total) {
      break
    }
  }

  return products
}

function productEntry(product: IProduct): ISitemapEntry {
  return {
    path: `/catalog/${product.slug}`,
    lastModified: lastModified(product.updatedAt),
    // Главное фото — то же, что у карточки каталога и в `og:image`.
    image: (product.images.find(image => image.isPrimary) ?? product.images[0])?.url,
  }
}

/**
 * Индексируемые страницы категорий. Отказ списка категорий карту не роняет,
 * как и у брендов: страницы от этого отвечать не перестают, а карту поисковик
 * перечитает через час.
 */
async function collectCategoryEntries(products: readonly IProduct[]): Promise<ISitemapEntry[]> {
  try {
    return categorySitemapPaths(await listCategories(), products).map(path => ({ path }))
  } catch {
    return []
  }
}

/**
 * Идущие сейчас акции. Только они: страница не начавшейся, закончившейся или
 * выключенной акции отвечает 404, а в карте сайта такому адресу не место.
 *
 * Отказ списка акций карту не роняет, в отличие от каталога: акции - временная
 * добавка, и поисковик, не увидевший их в этот раз, не примет их за снятые
 * товары - он просто перечитает карту через час.
 */
async function collectPromotionEntries(): Promise<ISitemapEntry[]> {
  try {
    const promotions = await listPublicPromotions()

    return promotions.map(promotion => ({
      path: `/promotions/${promotion.slug}`,
      // У акции нет собственной даты правки в публичной выдаче: честнее без `lastmod`.
    }))
  } catch {
    return []
  }
}

/**
 * Индексируемые страницы брендов. Отказ списка карту не роняет, как и у акций:
 * поисковик, не увидевший их один раз, перечитает карту через час, а сами
 * страницы от этого не перестают отвечать.
 */
async function collectBrandEntries(): Promise<ISitemapEntry[]> {
  try {
    return brandSitemapEntries(await listBrandPages())
  } catch {
    return []
  }
}

/**
 * Витрина сертификатов. `GET /certificates` отвечает 404, пока она выключена на
 * API (`GIFT_CERTIFICATES_ON_SALE`), - тогда записей нет, как и страниц. Любой
 * отказ даёт то же: карту это не роняет (поисковик перечитает её через час), а
 * ссылку на несуществующую страницу она не получит.
 */
async function collectCertificateEntries(): Promise<ISitemapEntry[]> {
  try {
    return certificateSitemapEntries(await listCertificates())
  } catch {
    return []
  }
}

export const getServerSideProps: GetServerSideProps = async ({ res }) => {
  let products: IProduct[]

  try {
    products = await collectProducts()
  } catch {
    // Половина карты хуже её отсутствия: поисковик принял бы недостающие
    // адреса за снятые. 503 он перечитает, усечённый список — запомнит.
    res.statusCode = SERVICE_UNAVAILABLE
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    res.setHeader('Retry-After', '3600')
    res.end('catalog unavailable')

    return { props: {} }
  }

  res.setHeader('Content-Type', 'application/xml; charset=utf-8')
  res.setHeader('Cache-Control', CACHE_CONTROL)
  res.end(
    buildSitemap(publicConfig('siteUrl'), [
      ...STATIC_SITEMAP_ENTRIES,
      ...(await collectPromotionEntries()),
      ...(await collectCategoryEntries(products)),
      ...(await collectBrandEntries()),
      ...(await collectCertificateEntries()),
      ...products.map(productEntry),
    ])
  )

  return { props: {} }
}

/** Ответ уже закрыт в `getServerSideProps` — рендерить нечего. */
const SitemapPage = (): null => null

export default SitemapPage
