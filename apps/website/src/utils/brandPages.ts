import type { IBreadcrumb } from '@/utils/jsonLd'
import { DELIVERY_ROUTE } from '@/utils/shopFacts'

/**
 * Страницы брендов (`SEO_PLAN.md`, 3.2): адреса, заголовки, тексты для
 * поисковика и правило индексации.
 *
 * Отдельно от `seo.ts` по той же причине, что `promotionSeo.ts` и
 * `infoPages.ts`: модуль чистый, без виджетов, и его без подмен читают тест
 * длин, карта сайта и сами страницы. Бюджет тот же, что у всего сайта:
 * `<title>` до 60 знаков, описание 140-160.
 *
 * Ничего не выдумывается (правило 2 плана): о бренде здесь говорится только
 * то, что есть в справочнике, - имя, русские написания, число товаров, - и
 * общие факты магазина из `shopFacts.ts`. Текст о самом бренде пишет владелец
 * в админке; код его не сочиняет и не дополняет.
 */

/** Того, что ниже, в типах API хватает - страница передаёт и элемент списка, и сам бренд. */
interface IBrandBasics {
  name: string
  slug: string
  altNames: string[]
}

export const BRANDS_PATH = '/brands'

export const brandPath = (slug: string): string => `${BRANDS_PATH}/${slug}`

const SITE_NAME = 'Sululu'
const TITLE_LIMIT = 60
const DESCRIPTION_LIMIT = 160

/**
 * Сколько товаров нужно бренду, чтобы его страница пошла в индекс (вместе с
 * текстом владельца). Страница с одним товаром - тонкий дубль карточки этого
 * товара; план прямо требует «хотя бы два».
 */
export const MIN_INDEXABLE_PRODUCTS = 2

/** Оглавление брендов: подпись в крошках и подвале, `<title>` и описание. */
export const BRANDS_HUB = {
  path: BRANDS_PATH,
  name: 'Бренды',
  title: `Бренды косметики в Бишкеке - каталог ${SITE_NAME}`,
  description: `Бренды каталога ${SITE_NAME} с русскими написаниями: выберите марку и посмотрите её товары. Выгодные цены, доставка ${DELIVERY_ROUTE}.`,
} as const

/**
 * Индексируется ли страница бренда: есть текст владельца **и** хотя бы два
 * товара. Иначе страница отдаёт `noindex, follow` и не попадает в карту сайта:
 * список из пары карточек без единого слова о бренде поисковик сочтёт
 * пустой страницей, а ссылки с неё на товары пусть всё равно работают.
 */
export const isBrandIndexable = (brand: {
  description: string | null
  productCount: number
}): boolean =>
  brand.description !== null &&
  brand.description.trim() !== '' &&
  brand.productCount >= MIN_INDEXABLE_PRODUCTS

/** То же правило по элементу списка брендов - для карты сайта. */
export const isListedBrandIndexable = (brand: {
  hasDescription: boolean
  productCount: number
}): boolean => brand.hasDescription && brand.productCount >= MIN_INDEXABLE_PRODUCTS

/** H1 страницы бренда - «{Бренд} в Бишкеке», как просит план. */
export const brandHeading = (brand: Pick<IBrandBasics, 'name'>): string => `${brand.name} в Бишкеке`

/**
 * Видимая строка с русскими написаниями: «B:Lab (Б Лаб, Би Лаб)». `null` -
 * написаний нет, и строки нет. Видимым текстом, а не в мета-тегах: по ним ищут,
 * и поисковик верит только тому, что стоит на странице.
 */
export const brandSpellingLine = (brand: Pick<IBrandBasics, 'name' | 'altNames'>): string | null =>
  brand.altNames.length > 0 ? `${brand.name} (${brand.altNames.join(', ')})` : null

/**
 * Текст владельца - абзацами. Бэкенд хранит его простым текстом с пустой
 * строкой между абзацами; одиночный перенос внутри абзаца - пробел. HTML здесь
 * не бывает: React выводит строку как текст, разметка из неё не исполняется.
 */
export const descriptionParagraphs = (description: string | null): string[] =>
  (description ?? '')
    .split(/\n\s*\n/u)
    .map(paragraph => paragraph.replace(/\s+/gu, ' ').trim())
    .filter(paragraph => paragraph !== '')

const PLURAL = new Intl.PluralRules('ru-RU')

/** «1 товар», «3 товара», «12 товаров». */
export const productCountLabel = (count: number): string => {
  const category = PLURAL.select(count)
  const word = category === 'one' ? 'товар' : category === 'few' ? 'товара' : 'товаров'

  return `${count} ${word}`
}

const firstFitting = (variants: readonly string[], limit: number): string =>
  variants.find(variant => variant.length <= limit) ?? variants[variants.length - 1]

/**
 * `<title>` бренда: «B:Lab (Б Лаб) в Бишкеке - купить | Sululu».
 *
 * Русское написание - первое из списка, в скобках, пока помещается: по нему
 * ищут, а в заголовке поисковик подсвечивает совпадение. Потом, как и у
 * товара, уходит имя магазина, затем «купить». Имя бренда не режется никогда.
 */
export const brandTitle = (brand: Pick<IBrandBasics, 'name' | 'altNames'>): string => {
  const spelled = brand.altNames.length > 0 ? `${brand.name} (${brand.altNames[0]})` : null
  const plain = brand.name

  return firstFitting(
    [
      ...(spelled === null
        ? []
        : [`${spelled} в Бишкеке - купить | ${SITE_NAME}`, `${spelled} в Бишкеке - купить`]),
      `${plain} в Бишкеке - купить | ${SITE_NAME}`,
      `${plain} в Бишкеке - купить`,
      `${plain} в Бишкеке`,
    ],
    TITLE_LIMIT
  )
}

/**
 * Описание бренда: кто, сколько товаров, как заказать, куда доставка.
 *
 * Варианты от полного к короткому, берётся первый, что помещается в 160:
 * сначала укорачивается строка про заявку, потом уходят лишние русские
 * написания (первое остаётся), доставка остаётся всегда. Каждая часть - факт магазина или справочника, без оценок.
 */
export const brandMetaDescription = (
  brand: Pick<IBrandBasics, 'name' | 'altNames'> & { productCount: number }
): string => {
  const count = productCountLabel(brand.productCount)
  const names = [
    brand.altNames.length > 0 ? `${brand.name} (${brand.altNames.join(', ')})` : null,
    brand.altNames.length > 1 ? `${brand.name} (${brand.altNames[0]})` : null,
    brand.name,
  ].filter((name): name is string => name !== null)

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

/** Крошки оглавления: «Главная / Бренды». Один массив - и для видимых, и для разметки. */
export const brandsHubBreadcrumbs = (): IBreadcrumb[] => [
  { name: 'Главная', path: '/' },
  { name: BRANDS_HUB.name, path: BRANDS_PATH },
]

/** Крошки бренда: «Главная / Бренды / {Бренд}». */
export const brandBreadcrumbs = (brand: Pick<IBrandBasics, 'name' | 'slug'>): IBreadcrumb[] => [
  ...brandsHubBreadcrumbs(),
  { name: brand.name, path: brandPath(brand.slug) },
]
