import type { GetServerSideProps } from 'next'
import { listProducts } from '@/services/endpoints/catalog'
import { listPublicPromotions } from '@/services/endpoints/promotions'
import { buildSitemap, type ISitemapEntry } from '@/utils/sitemap'
import { publicConfig } from '@/сonfig'

/**
 * Карта сайта.
 *
 * Отдаётся из `getServerSideProps`, а не лежит в `public`: каталог меняется
 * импортом xlsx и перед каждым сбором, и статический файл устаревал бы молча.
 * Компонент здесь формальность — ответ дописан в `res` и закрыт до того, как
 * Next дойдёт до рендера.
 *
 * В карте только те адреса, которые **существуют сейчас**: главная, каталог и
 * страница каждого товара. Категории и бренды живут в query-параметрах
 * (`/catalog?category=…`) — это не отдельные страницы, и в карту они попадут,
 * когда появятся настоящими маршрутами (фаза 3 плана).
 *
 * Товар, которого нет в текущем сборе, из карты **не исчезает**: его страница
 * жива и отвечает 200, а вычеркнуть адрес из карты — сказать поисковику, что
 * его больше нет (`SEO_PLAN.md`, задача 2.4). Уходят из неё только снятые
 * товары, которых нет и в самом каталоге.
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
 * Статические публичные адреса. Приватное (корзина, заявки, вход) закрыто в `robots.txt`.
 *
 * Политика обработки данных здесь наравне с витриной: на неё ссылается бот в первом
 * сообщении, её ищут поиском по названию магазина, и закрывать её от индексации значило
 * бы прятать документ, который существует ровно затем, чтобы его нашли. `lastmod` у неё
 * нет по той же причине, что у главной: дата редакции живёт в самой странице, а честной
 * машинной даты правки у статического файла не существует.
 */
const STATIC_ENTRIES: readonly ISitemapEntry[] = [
  { path: '/' },
  { path: '/catalog' },
  { path: '/privacy' },
]

/**
 * `updatedAt` в виде, который понимает формат карты сайта (W3C Datetime).
 * Значение приходит из API строкой; нечитаемую дату лучше не писать вовсе,
 * чем писать наугад.
 */
function lastModified(updatedAt: string): string | undefined {
  const parsed = new Date(updatedAt)

  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString()
}

async function collectProductEntries(): Promise<ISitemapEntry[]> {
  const entries: ISitemapEntry[] = []

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    // Последовательно, а не пачкой: сколько всего страниц, известно только из
    // первого ответа.
    const chunk = await listProducts({ page, pageSize: PAGE_SIZE })

    entries.push(
      ...chunk.items.map(product => ({
        path: `/catalog/${product.slug}`,
        lastModified: lastModified(product.updatedAt),
        // Главное фото — то же, что у карточки каталога и в `og:image`.
        image: (product.images.find(image => image.isPrimary) ?? product.images[0])?.url,
      }))
    )

    if (chunk.items.length === 0 || entries.length >= chunk.total) {
      break
    }
  }

  return entries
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

export const getServerSideProps: GetServerSideProps = async ({ res }) => {
  let productEntries: ISitemapEntry[]

  try {
    productEntries = await collectProductEntries()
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
      ...STATIC_ENTRIES,
      ...(await collectPromotionEntries()),
      ...productEntries,
    ])
  )

  return { props: {} }
}

/** Ответ уже закрыт в `getServerSideProps` — рендерить нечего. */
const SitemapPage = (): null => null

export default SitemapPage
