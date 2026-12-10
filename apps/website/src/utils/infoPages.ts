import type { IBreadcrumb } from '@/utils/jsonLd'

/**
 * Справочные страницы магазина (`SEO_PLAN.md`, фаза 5): «Доставка и оплата»,
 * «О магазине», «Контакты» — адрес, подпись в крошках и тексты для поисковика.
 *
 * Отдельно от `seo.ts` по той же причине, что и `promotionSeo.ts`: модуль
 * чистый, без стилей `widgets`, и его без подмен читают и тест длин, и карта
 * сайта (`utils/sitemap.ts`). Бюджет тот же: `<title>` до 60 знаков, описание
 * 140–160 — длиннее обрежут, короче останется пустое место в выдаче.
 *
 * Каждое утверждение здесь — из таблицы «Факты владельца (08.12.2026)» в
 * `SEO_PLAN.md` или из того, как устроен сам магазин (`docs/domain.md`). Чего
 * там нет — цены доставки, адреса, телефона — нет и здесь.
 */

export interface IInfoPage {
  /** Путь страницы; он же `canonical` и адрес в карте сайта. */
  path: string
  /** Заголовок страницы (`h1`) и последнее звено крошек. */
  name: string
  title: string
  description: string
}

/** «Казахстан» — в заголовке намеренно: пятая часть показов приходит оттуда. */
export const DELIVERY_PAGE: IInfoPage = {
  path: '/delivery',
  name: 'Доставка и оплата',
  title: 'Доставка и оплата - Бишкек, регионы КР и Казахстан | Sululu',
  description:
    'Доставка по Бишкеку, регионам Кыргызстана и в Казахстан - до 5 рабочих дней от закрытия сбора. Оплата переводом на карту: О!Деньги, Бакай Банк, MBank, Simbank.',
}

export const ABOUT_PAGE: IInfoPage = {
  path: '/about',
  name: 'О магазине',
  title: 'О магазине Sululu - как работает сбор и откуда товар',
  description:
    'Как устроен магазин Sululu: заявки до закрытия сбора, закупка общим заказом, подтверждение и счёт в Telegram. Корейские бренды - напрямую из Кореи.',
}

export const CONTACTS_PAGE: IInfoPage = {
  path: '/contacts',
  name: 'Контакты',
  title: 'Контакты Sululu - Instagram и Telegram-бот',
  description:
    'Как связаться с Sululu: Instagram @sululu_kg и Telegram-бот магазина. Заявки оформляются на сайте, а подтверждение, счёт и ответы на вопросы приходят в боте.',
}

/** В этом порядке страницы стоят в карте сайта и в подвале. */
export const INFO_PAGES: readonly IInfoPage[] = [DELIVERY_PAGE, ABOUT_PAGE, CONTACTS_PAGE]

/**
 * Крошки справочной страницы: «Главная» и она сама. Один массив уходит и в
 * видимые `Breadcrumbs`, и в `BreadcrumbList` — две копии разъехались бы.
 */
export function infoBreadcrumbs(page: IInfoPage): IBreadcrumb[] {
  return [
    { name: 'Главная', path: '/' },
    { name: page.name, path: page.path },
  ]
}
