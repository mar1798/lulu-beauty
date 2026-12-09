import type { IBreadcrumb } from '@/utils/jsonLd'
import { DELIVERY_ROUTE } from '@/utils/shopFacts'

/**
 * Раздел статей `/guides` (`SEO_PLAN.md`, фаза 7): адреса, заголовки, тексты
 * для поисковика и правило индексации.
 *
 * Модуль чистый, как `brandPages.ts`: его без подмен читают страницы, карта
 * сайта и тесты. Бюджет тот же, что у всего сайта: `<title>` до 60 знаков,
 * описание до 160.
 *
 * Ничего не выдумывается (правило 2 плана): заголовок, вводку и текст статьи
 * пишет владелец в админке, а здесь они только укорачиваются под бюджет. У
 * оглавления своих слов две строки - имя раздела и одна нейтральная фраза.
 */

export const GUIDES_PATH = '/guides'

export const articlePath = (slug: string): string => `${GUIDES_PATH}/${slug}`

const SITE_NAME = 'Sululu'
const TITLE_LIMIT = 60
const DESCRIPTION_LIMIT = 160

/** Оглавление статей: подпись в крошках и подвале, `<title>` и описание. */
export const GUIDES_HUB = {
  path: GUIDES_PATH,
  name: 'Статьи',
  title: `Статьи о косметике и уходе - ${SITE_NAME}`,
  description: `Статьи ${SITE_NAME} о косметике и уходе со ссылками на товары каталога. Выгодные цены, доставка ${DELIVERY_ROUTE}.`,
  /** Пока статей нет: одна нейтральная фраза, без обещаний. */
  emptyText: 'Здесь будут появляться статьи о косметике и уходе.',
} as const

/**
 * Сколько ссылок нужно статье для индекса. То же правило показывает владельцу
 * форма статьи (`hasEnoughArticleLinks` в `widgets/utils/articleBody.ts`);
 * копия здесь - потому что модуль чистый и баррель виджетов в него не тянется,
 * а `articlePages.test.ts` следит, чтобы копии не разошлись.
 */
export const MIN_INDEXABLE_ARTICLE_PRODUCTS = 2
export const MIN_INDEXABLE_ARTICLE_CATEGORIES = 1

/**
 * Индексируется ли статья: опубликована (иначе её страницы нет вовсе) и
 * ссылается минимум на 2 живых товара и 1 категорию - правило плана «каждая
 * статья ссылается минимум на 2 товара и 1 категорию». Без ссылок статья не
 * ведёт ни в каталог, ни к цене, и сама по себе отвечает хуже карточки товара;
 * такая страница отдаёт `noindex, follow` и не попадает в карту сайта.
 */
export const isArticleIndexable = (article: {
  productCount: number
  categoryCount: number
}): boolean =>
  article.productCount >= MIN_INDEXABLE_ARTICLE_PRODUCTS &&
  article.categoryCount >= MIN_INDEXABLE_ARTICLE_CATEGORIES

/** Есть ли в оглавлении хоть одна индексируемая статья - тогда и само оглавление в карте. */
export const hasIndexableArticles = (
  articles: readonly { productCount: number; categoryCount: number }[]
): boolean => articles.some(isArticleIndexable)

/**
 * Строка не длиннее `limit`: целиком, а если не влезает - по последней границе
 * слова с многоточием. Слово пополам не режется: обрубок в выдаче читается
 * как опечатка магазина.
 */
export const truncateAtWord = (text: string, limit: number): string => {
  const clean = text.replace(/\s+/gu, ' ').trim()

  if (clean.length <= limit) {
    return clean
  }

  const head = clean.slice(0, limit)
  const boundary = head.lastIndexOf(' ')
  // Одно слово длиннее бюджета - режем по бюджету, иначе строки не будет вовсе.
  const cut = boundary > 0 ? head.slice(0, boundary) : head.slice(0, limit - 1)

  return `${cut.replace(/[\s,.;:!?-]+$/u, '')}…`
}

/**
 * `<title>` статьи: «{Заголовок} | Sululu», пока влезает в 60; иначе
 * заголовок один, а длинный - укороченный по слову. Поисковик показывает около
 * 60 знаков, и форма в админке предупреждает владельца об этом.
 */
export const articleTitle = (article: { title: string }): string => {
  const withSite = `${article.title} | ${SITE_NAME}`

  if (withSite.length <= TITLE_LIMIT) {
    return withSite
  }

  return truncateAtWord(article.title, TITLE_LIMIT)
}

/**
 * Описание статьи - её вводка, укороченная по слову до 160. Вводку пишет
 * владелец, и без неё статью не опубликовать (`article_incomplete`); заголовок
 * - лишь страховка на случай пустой строки.
 */
export const articleMetaDescription = (article: { title: string; lead: string }): string =>
  truncateAtWord(article.lead.trim() === '' ? article.title : article.lead, DESCRIPTION_LIMIT)

/** Крошки оглавления: «Главная / Статьи». Один массив - и для видимых, и для разметки. */
export const guidesHubBreadcrumbs = (): IBreadcrumb[] => [
  { name: 'Главная', path: '/' },
  { name: GUIDES_HUB.name, path: GUIDES_PATH },
]

/** Крошки статьи: «Главная / Статьи / {Заголовок}». */
export const articleBreadcrumbs = (article: { title: string; slug: string }): IBreadcrumb[] => [
  ...guidesHubBreadcrumbs(),
  { name: article.title, path: articlePath(article.slug) },
]
