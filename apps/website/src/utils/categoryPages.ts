import type { ICategory } from 'widgets/types'
import { productCountLabel } from '@/utils/brandPages'
import type { IBreadcrumb } from '@/utils/jsonLd'
import { DELIVERY_ROUTE } from '@/utils/shopFacts'

/**
 * Страницы категорий (`SEO_PLAN.md`, 3.1): адреса, заголовки, тексты для
 * поисковика, правило индексации и подсчёт товаров по разделам.
 *
 * Модуль чистый, как `brandPages.ts`: его без подмен читают тест длин, карта
 * сайта, сама страница и `proxy.ts` (переадресация старого `?category=`).
 * Бюджет тот же, что у всего сайта: `<title>` до 60 знаков, описание 140-160.
 *
 * Ничего не выдумывается (правило 2 плана): о категории здесь говорится только
 * то, что есть в каталоге, - её имя, раздел, число товаров, - и общие факты
 * магазина из `shopFacts.ts`. Текста о категории (3.3) нет, и код его не пишет.
 */

/**
 * Адрес страницы категории - `/catalog/category/<slug>`, а не
 * `/catalog/<slug>` из плана: `/catalog/<slug>` уже занят страницами товаров,
 * а единственности слага между товарами и категориями API не держит. Общий
 * сегмент молча заслонил бы товар категорией или наоборот. Здесь же путь на
 * сегмент длиннее, с товаром он не пересекается никогда, и остаётся внутри
 * `/catalog` - крошки и адрес говорят одно и то же.
 */
export const CATEGORY_PATH_PREFIX = '/catalog/category'

export const categoryPath = (slug: string): string => `${CATEGORY_PATH_PREFIX}/${slug}`

const SITE_NAME = 'Sululu'
const TITLE_LIMIT = 60
const DESCRIPTION_LIMIT = 160

/**
 * Сколько видимых товаров нужно странице категории, чтобы пойти в индекс.
 *
 * В отличие от бренда, текст владельца здесь не требуется: список товаров
 * раздела сам по себе отвечает на запрос «тонер Бишкек» - это и есть то, что
 * ищут, и такой страницы на сайте больше нет. Страница бренда без текста о
 * бренде - тот же список, но по запросу о марке ждут слов о марке, и план прямо
 * требует их для индекса. С одним товаром категория - тонкий дубль его
 * карточки, поэтому порог тот же: два.
 */
export const MIN_INDEXABLE_CATEGORY_PRODUCTS = 2

export const isCategoryIndexable = (productCount: number): boolean =>
  productCount >= MIN_INDEXABLE_CATEGORY_PRODUCTS

/**
 * Раздел подкатегории - только если он нашёлся и сам стоит на верхнем уровне
 * (вложенность одна, `categoryTree` в `widgets` рассуждает так же). Иначе
 * категория считается разделом сама.
 */
export const categorySection = (
  category: ICategory,
  categories: readonly ICategory[]
): ICategory | null => {
  if (category.parentId === null) {
    return null
  }

  const parent = categories.find(item => item.id === category.parentId)

  return parent === undefined || parent.parentId !== null ? null : parent
}

/**
 * Подкатегории раздела в порядке `GET /categories` (`sortOrder`). У
 * подкатегории своих подкатегорий не бывает (бэкенд держит одну вложенность),
 * так что список у неё пуст сам собой.
 */
export const subcategoriesOf = (
  category: ICategory,
  categories: readonly ICategory[]
): ICategory[] => categories.filter(item => item.parentId === category.id)

/**
 * Товаров в каждой категории по слагу - так, как их показывает страница:
 * у раздела - свои и всех подкатегорий (фильтр `category=` на бэкенде
 * расширяет раздел так же). `products` - живые товары публичного списка.
 */
export const categoryProductCounts = (
  categories: readonly ICategory[],
  products: readonly { categoryId: string | null }[]
): Map<string, number> => {
  const own = new Map<string, number>()

  for (const product of products) {
    if (product.categoryId !== null) {
      own.set(product.categoryId, (own.get(product.categoryId) ?? 0) + 1)
    }
  }

  return new Map(
    categories.map(category => {
      const children = subcategoriesOf(category, categories)
      const total = [category, ...children].reduce((sum, item) => sum + (own.get(item.id) ?? 0), 0)

      return [category.slug, total]
    })
  )
}

/**
 * Слаг категории - тот же `SLUG_PATTERN`, что у бэкенда
 * (`apps/api/app/catalog/schemas.py`) и у `CATEGORY_PATH` в `api/revalidate.ts`.
 */
const CATEGORY_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/**
 * Куда переадресовать старый `/catalog?category=<slug>` - или `null`, если не
 * нужно. Читает `proxy.ts` на входящем запросе.
 *
 * Только когда `category` - единственный параметр и встречается один раз: это
 * и есть старая ссылка на категорию, и у неё теперь своя страница. Вид с
 * другими фильтрами (`brand`, `q`, `sort`, `page`) остаётся витриной - фильтры
 * там клиентские, и страница категории их не повторяет; канонический у такого
 * вида - `/catalog`, как у любого другого фильтра каталога.
 *
 * Существование категории здесь не проверяется: это стоило бы запроса к API на
 * каждый заход. Неизвестный слаг уходит на страницу категории и получает там
 * честный 404 - раньше на его месте была пустая выдача витрины.
 */
export const legacyCategoryRedirectPath = (params: URLSearchParams): string | null => {
  const keys = [...params.keys()]

  if (keys.length !== 1 || keys[0] !== 'category') {
    return null
  }

  const slug = params.get('category') ?? ''

  return CATEGORY_SLUG.test(slug) ? categoryPath(slug) : null
}

/** Имя с разделом в скобках - «Крем (Уход за лицом)»: «Крем» без раздела двусмыслен. */
const qualifiedName = (category: ICategory, section: ICategory | null): string | null =>
  section === null ? null : `${category.name} (${section.name})`

const firstFitting = (variants: readonly string[], limit: number): string =>
  variants.find(variant => variant.length <= limit) ?? variants[variants.length - 1]

/**
 * `<title>`: «Крем (Уход за лицом) - купить в Бишкеке | Sululu».
 *
 * Лесенка, как у бренда: уходит имя магазина, потом раздел в скобках, потом
 * «купить». Имя категории не режется никогда.
 */
export const categoryTitle = (category: ICategory, section: ICategory | null): string => {
  const qualified = qualifiedName(category, section)

  return firstFitting(
    [
      ...(qualified === null
        ? []
        : [`${qualified} - купить в Бишкеке | ${SITE_NAME}`, `${qualified} - купить в Бишкеке`]),
      `${category.name} - купить в Бишкеке | ${SITE_NAME}`,
      `${category.name} - купить в Бишкеке`,
      `${category.name} в Бишкеке`,
    ],
    TITLE_LIMIT
  )
}

/**
 * Описание: что, сколько товаров, как заказать, куда доставка - первый
 * вариант, что помещается в 160. Сначала укорачивается строка про заявку,
 * потом уходит раздел в скобках; доставка остаётся всегда.
 */
export const categoryMetaDescription = (
  category: ICategory,
  section: ICategory | null,
  productCount: number
): string => {
  const count = productCountLabel(productCount)
  const names = [qualifiedName(category, section), category.name].filter(
    (name): name is string => name !== null
  )

  const delivery = `Доставка ${DELIVERY_ROUTE}.`
  const tails = [
    `Заявка на сайте, счёт - в Telegram. ${delivery}`,
    `Заявка на сайте. ${delivery}`,
    delivery,
  ]

  const variants = names.flatMap(name =>
    tails.map(tail => `${name} в Бишкеке по выгодным ценам: ${count} в каталоге. ${tail}`)
  )

  return firstFitting(variants, DESCRIPTION_LIMIT)
}

/**
 * Крошки: «Главная / Каталог / {Раздел} / {Подкатегория}». Один массив - и для
 * видимых крошек, и для `BreadcrumbList`.
 */
export const categoryBreadcrumbs = (
  category: ICategory,
  section: ICategory | null
): IBreadcrumb[] => [
  { name: 'Главная', path: '/' },
  { name: 'Каталог', path: '/catalog' },
  ...(section === null ? [] : [{ name: section.name, path: categoryPath(section.slug) }]),
  { name: category.name, path: categoryPath(category.slug) },
]

/**
 * Страницы категорий для карты сайта: только индексируемые - с двумя и больше
 * видимыми товарами (у раздела - вместе с подкатегориями). `lastmod` нет:
 * у категории даты правки в публичной выдаче нет, а список меняется вместе
 * со всем каталогом.
 */
export const categorySitemapPaths = (
  categories: readonly ICategory[],
  products: readonly { categoryId: string | null }[]
): string[] => {
  const counts = categoryProductCounts(categories, products)

  return categories
    .filter(category => isCategoryIndexable(counts.get(category.slug) ?? 0))
    .map(category => categoryPath(category.slug))
}
