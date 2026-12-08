import type { IFaqItem, IProduct } from 'widgets/types'
import {
  formatVariant,
  formatVolume,
  gtinProperty,
  imagesForVariant,
  variantShades,
  variantVolumes,
} from 'widgets/utils'
import { INSTAGRAM_URL } from '@/utils/contacts'
import {
  absoluteUrl,
  productDescription,
  productFullName,
  SITE_DESCRIPTION,
  SITE_NAME,
} from '@/utils/seo'
import { publicConfig } from '@/сonfig'

/**
 * Микроразметка `schema.org` — то же, что уже написано на странице, но в
 * виде, который поисковик читает без догадок: цена, наличие, марка, ветка
 * хлебных крошек, вопросы и ответы.
 *
 * Правило здесь одно и жёсткое: **в разметку попадает только то, что
 * посетитель видит на той же странице**. Разметка, обещающая больше страницы,
 * — прямой путь к ручным санкциям, а не к расширенному сниппету. Поэтому тут
 * нет ни `aggregateRating`, ни `review` (настоящих отзывов у магазина нет), ни
 * сроков доставки в `Offer` (их нет и в тексте сайта — это фаза 5 плана).
 *
 * Узлы собираются функциями, а рисует их `components/JsonLd.tsx`.
 */

/** Узел разметки. Значения произвольные — схема проверяется Rich Results Test, не типами. */
export type IJsonLdNode = Record<string, unknown>

const SCHEMA_CONTEXT = 'https://schema.org'

const COUNTRY = { '@type': 'Country', name: 'Kyrgyzstan' } as const

const CURRENCY = 'KGS'

const CENTS_IN_UNIT = 100

/** Знак марки квадратом, 180×180 — `public/logo.png`. */
const LOGO_PATH = '/logo.png'

/**
 * Постоянный адрес магазина как сущности. Ссылаться на него из `Offer`
 * дешевле, чем повторять организацию целиком: поисковик склеивает узлы по
 * `@id` и видит одного продавца, а не по одному на каждый товар.
 */
const STORE_ID = `${absoluteUrl('/')}#store`

/** Цена в сомах: в базе и в API она целыми копейками (правило «деньги — `*_cents`»). */
function priceUnits(priceCents: number): string {
  return (priceCents / CENTS_IN_UNIT).toFixed(priceCents % CENTS_IN_UNIT === 0 ? 0 : 2)
}

/**
 * Магазин. Рисуется на всех страницах из `_app`.
 *
 * `sameAs` — не украшение: он связывает домен с реальными аккаунтами магазина
 * и помогает отличить `sululu.store` от чужих похожих имён. Пустой адрес бота
 * (локальная сборка без переменной окружения) в список не попадает — ссылка в
 * никуда хуже её отсутствия.
 *
 * `logo` — тот же знак марки, что в значке вкладки, но отдельным файлом и
 * размером, который поисковик берёт в карточку организации (у Google порог —
 * 112×112). Значок рядом со ссылкой в выдаче он не заменяет: тот берётся из
 * `favicon.ico` при обходе главной, и разметка на него не влияет.
 */
export function storeLd(): IJsonLdNode {
  const botUsername = publicConfig('telegramBotUsername')

  const sameAs = [INSTAGRAM_URL, botUsername === '' ? null : `https://t.me/${botUsername}`].filter(
    (link): link is string => link !== null
  )

  return {
    '@context': SCHEMA_CONTEXT,
    '@type': 'OnlineStore',
    '@id': STORE_ID,
    name: SITE_NAME,
    url: absoluteUrl('/'),
    description: SITE_DESCRIPTION,
    logo: absoluteUrl(LOGO_PATH),
    image: absoluteUrl(LOGO_PATH),
    areaServed: COUNTRY,
    currenciesAccepted: CURRENCY,
    sameAs,
  }
}

/** Наличие для `Offer`: вне сбора — `PreOrder`, см. `productLd`. */
function availability(inStock: boolean): string {
  return inStock ? 'https://schema.org/InStock' : 'https://schema.org/PreOrder'
}

/** Предложение по одной цене: магазин из `storeLd` продаёт по этому адресу. */
function offerLd(url: string, priceCents: number, inStock: boolean): IJsonLdNode {
  return {
    '@type': 'Offer',
    url,
    priceCurrency: CURRENCY,
    price: priceUnits(priceCents),
    availability: availability(inStock),
    areaServed: COUNTRY,
    seller: { '@id': STORE_ID },
  }
}

/** Штрихкод под своим свойством (`gtin13` для EAN-13); пустой не пишется вовсе. */
function gtinLd(gtin: string | null | undefined): IJsonLdNode {
  return gtin === null || gtin === undefined || gtin === '' ? {} : { [gtinProperty(gtin)]: gtin }
}

/**
 * Адрес страницы товара с выбранным вариантом. Страница по нему открывается
 * сразу на этом объёме и тоне — с его ценой, наличием и фото (`?variant=` в
 * `pages/catalog/[slug].tsx`); без этого Google не принимает варианты одной
 * страницы. Канонический адрес у страницы один — без параметра.
 */
export function variantUrl(slug: string, variantId: string): string {
  return `${absoluteUrl(`/catalog/${slug}`)}?variant=${encodeURIComponent(variantId)}`
}

/**
 * Товар.
 *
 * Товар в одном варианте — `Product` с одним `Offer`, штрихкод на самом
 * `Product`. Товар в нескольких объёмах или тонах — `ProductGroup` с
 * `hasVariant`: каждый вариант — свой `Product` со своей ценой, наличием,
 * штрихкодом, объёмом (`size`) и тоном (`color`), а `variesBy` называет, чем
 * они различаются. Так Google описывает варианты в документации к торговым
 * карточкам; прежний `AggregateOffer` с вилкой цен штрихкод нести не мог —
 * у вилки нет одного товара, которому он принадлежит. Цена каждого варианта
 * видна на странице: её показывает переключатель, а адрес варианта
 * (`variantUrl`) открывает страницу сразу на нём.
 *
 * `availability` у товара вне наличия — `PreOrder`, а не `OutOfStock`: у
 * магазина это не «кончилось», а «не в текущем сборе», и страница прямо
 * предлагает дождаться следующего. Описание берётся из базы, а когда владелец
 * его ещё не написал — то же самое, что стоит в `<meta name="description">`:
 * марка, название и цена. Ничего не выдумывается.
 *
 * Тон уходит в `color`, кроме ароматов (`shadeLabel: 'SCENT'`): аромат — не
 * цвет, а своего свойства у schema.org для него нет. Такой вариант отличается
 * названием («…, Rose»), и в `variesBy` аромат не попадает.
 *
 * `categoryPath` — категория с разделом впереди через « > »: так schema.org
 * записывает вложенную категорию.
 *
 * `alternateName` у товара — «как ещё называют», у `Brand` — русские
 * написания бренда (SEO_PLAN.md, 8.2). Обе пачки видны строкой под заголовком
 * (`ProductDetails`), поэтому разметка не обещает ничего, чего нет на
 * странице; в `keywords` и в скрытый текст они не попадают.
 */
export function productLd(product: IProduct, categoryPath: string | null): IJsonLdNode {
  const url = absoluteUrl(`/catalog/${product.slug}`)
  const name = productFullName(product)
  const brandName = product.brandInfo?.name ?? product.brand
  const brandAltNames = product.brandInfo?.altNames ?? []
  const productAltNames = product.altNames ?? []
  /*
    Главная фотография первой: из списка поисковик берёт первую пригодную, и
    это должна быть та же карточка, что уходит в `og:image` и в каталог.
  */
  const images = [...product.images]
    .sort((left, right) => Number(right.isPrimary) - Number(left.isPrimary))
    .map(image => image.url)
  const isColor = product.shadeLabel !== 'SCENT'

  const common: IJsonLdNode = {
    name,
    url,
    description: product.description ?? productDescription(product),
    // «Как ещё называют» — та же строка, что видна под заголовком страницы.
    ...(productAltNames.length > 0 && { alternateName: productAltNames }),
    ...(images.length > 0 && { image: images }),
    ...(brandName !== null && {
      brand: {
        '@type': 'Brand',
        name: brandName,
        // Русские написания бренда из справочника — тоже видны под заголовком.
        ...(brandAltNames.length > 0 && { alternateName: brandAltNames }),
      },
    }),
    ...(categoryPath !== null && { category: categoryPath }),
  }

  if (product.variants.length <= 1) {
    const [only] = product.variants
    const volume = formatVolume(product.volumeMl)
    const shade = only?.shade ?? null

    return {
      '@context': SCHEMA_CONTEXT,
      '@type': 'Product',
      ...common,
      ...gtinLd(only?.gtin),
      ...(volume !== null && { size: volume }),
      ...(shade !== null && isColor && { color: shade }),
      offers: offerLd(url, product.priceCents, product.inStock),
    }
  }

  const variesBySize = variantVolumes(product.variants).length > 1
  const variesByColor = isColor && variantShades(product.variants).length > 1
  const variesBy = [
    ...(variesBySize ? ['https://schema.org/size'] : []),
    ...(variesByColor ? ['https://schema.org/color'] : []),
  ]

  return {
    '@context': SCHEMA_CONTEXT,
    '@type': 'ProductGroup',
    ...common,
    productGroupID: product.id,
    ...(variesBy.length > 0 && { variesBy }),
    hasVariant: product.variants.map(variant => {
      const label = formatVariant(variant.volumeMl, variant.shade)
      const volume = formatVolume(variant.volumeMl)
      const shade = variant.shade ?? null
      // Первое фото варианта — тем же правилом, что галерея на странице.
      const [image] = imagesForVariant(product.images, variant)

      return {
        '@type': 'Product',
        name: label === null ? name : `${name}, ${label}`,
        sku: variant.id,
        ...gtinLd(variant.gtin),
        ...(image !== undefined && { image: image.url }),
        ...(volume !== null && { size: volume }),
        ...(shade !== null && isColor && { color: shade }),
        offers: offerLd(variantUrl(product.slug, variant.id), variant.priceCents, variant.inStock),
      }
    }),
  }
}

/** Звено крошек: подпись и путь — ровно те же, что нарисованы на странице. */
export interface IBreadcrumb {
  name: string
  path: string
}

/**
 * Хлебные крошки.
 *
 * Список обязан совпадать с видимой цепочкой звено в звено, включая последнее:
 * поисковик сверяет разметку с разметкой страницы, а не принимает на веру.
 */
export function breadcrumbsLd(items: readonly IBreadcrumb[]): IJsonLdNode {
  return {
    '@context': SCHEMA_CONTEXT,
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: absoluteUrl(item.path),
    })),
  }
}

/**
 * Список товаров страницы.
 *
 * Только адреса и подписи, без цен: цена живёт на самой карточке, и дублировать
 * её в списке значит завести второе место, где она может разойтись с каталогом.
 * `position` сквозной по странице выдачи, а не по всему каталогу.
 */
export function productListLd(products: readonly IProduct[]): IJsonLdNode {
  return {
    '@context': SCHEMA_CONTEXT,
    '@type': 'ItemList',
    itemListElement: products.map((product, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: productFullName(product),
      url: absoluteUrl(`/catalog/${product.slug}`),
    })),
  }
}

/** Метка места ссылки в ответе — та же, что у `FaqAccordion`. */
const LINK_SLOT = '{link}'

/**
 * Ответ обычным текстом.
 *
 * На экране вместо `{link}` стоит ссылка с подписью `action.label`, а без
 * метки та же ссылка приписывается в конец — здесь повторяется ровно это
 * поведение, только подписью. Адрес в текст не попадает: в разметке он был бы
 * лишним, а отличаться от видимого ответа она не должна.
 */
function faqAnswer(item: IFaqItem): string {
  if (item.action === undefined) {
    return item.answer
  }

  return item.answer.includes(LINK_SLOT)
    ? item.answer.replace(LINK_SLOT, item.action.label)
    : `${item.answer} ${item.action.label}`
}

/**
 * Блок «Что обычно спрашивают».
 *
 * Принимает тот же массив, которым набрана секция на главной: разметка,
 * собранная из отдельной копии текстов, разошлась бы с видимыми ответами при
 * первой же правке — а это ровно то, за что снимают расширенный сниппет.
 */
export function faqLd(items: readonly IFaqItem[]): IJsonLdNode {
  return {
    '@context': SCHEMA_CONTEXT,
    '@type': 'FAQPage',
    mainEntity: items.map(item => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: { '@type': 'Answer', text: faqAnswer(item) },
    })),
  }
}
