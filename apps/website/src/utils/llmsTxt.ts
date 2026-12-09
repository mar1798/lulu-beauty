/**
 * Сборка `/llms.txt` (`SEO_PLAN.md`, 9.5) - чистая функция, отдельно от
 * `pages/llms.txt.ts`, чтобы её проверял тест (`llmsTxt.test.ts`): страница
 * сама ходит в API и пишет в `res`.
 *
 * Формат - по соглашению llms.txt (llmstxt.org): `# Название`, одна строка
 * сводки цитатой `>`, дальше короткие разделы со списками ссылок
 * `- [подпись](адрес): пояснение`. Адреса абсолютные: файл читают вне сайта,
 * базы у читателя нет.
 *
 * Новых фактов здесь нет и быть не должно. Короткие факты берутся из
 * `utils/shopFacts.ts` (таблица «Факты владельца (08.12.2026)» в плане),
 * описания страниц - из `utils/infoPages.ts`, контакты - из `utils/contacts.ts`,
 * а порядок заказа - тот же, что на `/about` (`docs/domain.md`). Но несколько
 * фраз повторены вручную, как в тексте `/delivery` и `/about`: доставщики-
 * посредники в регионы и Казахстан, стоимость в зависимости от адреса,
 * самовывоз по договорённости и корейские бренды напрямую из Кореи. Поменялся
 * такой факт - правьте его здесь вместе со страницами (список мест - в
 * `docs/seo.md`, «Trust pages»). Чего в фактах нет - цены доставки, телефона,
 * страны некорейских марок, - нет и тут.
 */

import { GUIDES_HUB, GUIDES_PATH, articlePath, isArticleIndexable } from '@/utils/articlePages'
import { BRANDS_HUB, BRANDS_PATH, brandPath, isListedBrandIndexable } from '@/utils/brandPages'
import { INSTAGRAM_HANDLE, INSTAGRAM_URL } from '@/utils/contacts'
import { ABOUT_PAGE, CONTACTS_PAGE, DELIVERY_PAGE } from '@/utils/infoPages'
import {
  asSentence,
  BARCODE_CHECK,
  CONFIRMATION,
  DELIVERY_AREA,
  DELIVERY_COST,
  DELIVERY_TIME,
  HOW_TO_ORDER,
  PAYMENT_METHODS,
  RETURN_POLICY,
} from '@/utils/shopFacts'

export const LLMS_TXT_PATH = '/llms.txt'

/** Бот магазина: ссылка и имя с `@`. Нет имени бота в окружении - строки о нём нет. */
export interface ILlmsBot {
  url: string
  handle: string
}

export interface ILlmsTxtInput {
  /** Адрес сайта без завершающего `/` (`NEXT_PUBLIC_SITE_URL`). */
  siteUrl: string
  bot: ILlmsBot | null
  /** Список `GET /brand-pages`; в файл попадают только индексируемые. Пусто - раздела нет. */
  brands: readonly {
    name: string
    slug: string
    hasDescription: boolean
    productCount: number
  }[]
  /** Список `GET /articles`; в файл попадают только индексируемые. Пусто - раздела нет. */
  articles: readonly {
    title: string
    slug: string
    productCount: number
    categoryCount: number
  }[]
}

/**
 * Сводка - одна строка: что за магазин и как он работает. Те же слова, что во
 * вводке `/about`, плюс город.
 */
const SUMMARY =
  'Sululu - интернет-магазин косметики и ухода в Бишкеке. Работает сборами: заявки принимаются, пока открыт сбор, товар закупается общим заказом, а подтверждение и счёт приходят в Telegram.'

/** Подпись ссылки в Markdown: квадратные скобки и обратный слеш в имени марки сломали бы ссылку. */
function linkText(text: string): string {
  return text.replace(/[\\[\]]/g, character => `\\${character}`)
}

function link(label: string, url: string, note?: string): string {
  const item = `- [${linkText(label)}](${url})`

  return note === undefined ? item : `${item}: ${note}`
}

function section(title: string, lines: readonly string[]): string {
  return [`## ${title}`, '', ...lines].join('\n')
}

export function buildLlmsTxt({ siteUrl, bot, brands, articles }: ILlmsTxtInput): string {
  const url = (path: string): string => `${siteUrl}${path}`
  const botName = bot === null ? 'Telegram-бот магазина' : `Telegram-бот ${bot.handle}`

  const order = section('Как заказать и оплатить', [
    `- Заказ: ${HOW_TO_ORDER}. Оплачивать на сайте ничего не нужно; пока сбор открыт, заявку можно изменить.`,
    `- Подтверждение и счёт: ${CONFIRMATION}, после закрытия сбора. Бот присылает счёт с суммой и реквизитами.`,
    `- Оплата: после подтверждения заявки - ${PAYMENT_METHODS}. Чек отправляется боту.`,
    '- Цены: выгодные - товар закупается общим заказом по всем заявкам сбора; в счёте - цены на момент подтверждения.',
  ])

  const delivery = section('Доставка и возврат', [
    `- Куда: ${DELIVERY_AREA}. В регионы Кыргызстана и в Казахстан - через доставщиков-посредников.`,
    `- Срок: ${DELIVERY_TIME} до получения.`,
    `- Стоимость доставки: ${DELIVERY_COST} и зависит от адреса. Самовывоз - по договорённости.`,
    `- Возврат: ${RETURN_POLICY}.`,
  ])

  // Только корейские марки: о происхождении остальных владелец не пишет.
  const origin = section('Откуда товар', [
    '- Товары корейских брендов приходят напрямую из Кореи.',
    `- ${asSentence(BARCODE_CHECK)}`,
  ])

  const contacts = section('Контакты', [
    link(`Instagram ${INSTAGRAM_HANDLE}`, INSTAGRAM_URL),
    ...(bot === null
      ? []
      : [link(botName, bot.url, 'подтверждение заявки, счёт, приём чека и ответы на вопросы')]),
  ])

  const indexableArticles = articles.filter(isArticleIndexable)

  const pages = section('Страницы', [
    link(
      'Каталог',
      url('/catalog'),
      'все товары с ценами; заказать можно то, что есть в текущем сборе'
    ),
    link(DELIVERY_PAGE.name, url(DELIVERY_PAGE.path), DELIVERY_PAGE.description),
    link(ABOUT_PAGE.name, url(ABOUT_PAGE.path), ABOUT_PAGE.description),
    link(CONTACTS_PAGE.name, url(CONTACTS_PAGE.path), CONTACTS_PAGE.description),
    link(BRANDS_HUB.name, url(BRANDS_PATH), 'бренды каталога с русскими написаниями'),
    // Оглавление статей - только когда есть хоть одна индексируемая: пустое
    // отдаёт `noindex`, как и в карте сайта.
    ...(indexableArticles.length > 0
      ? [
          link(
            GUIDES_HUB.name,
            url(GUIDES_PATH),
            'статьи о косметике и уходе со ссылками на товары каталога'
          ),
        ]
      : []),
  ])

  const brandLines = brands
    .filter(isListedBrandIndexable)
    .map(brand => link(brand.name, url(brandPath(brand.slug))))

  const articleLines = indexableArticles.map(article =>
    link(article.title, url(articlePath(article.slug)))
  )

  return [
    '# Sululu',
    `> ${SUMMARY}`,
    order,
    delivery,
    origin,
    contacts,
    pages,
    ...(brandLines.length > 0 ? [section('Бренды', brandLines)] : []),
    ...(articleLines.length > 0 ? [section('Статьи', articleLines)] : []),
  ]
    .join('\n\n')
    .concat('\n')
}
