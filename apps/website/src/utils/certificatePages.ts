import type { ICertificateFaceValue, IProduct, IPublicCertificate } from 'widgets/types'
import { formatPrice } from 'widgets/atoms'
import { DESCRIPTION_LIMIT, SITE_NAME, TITLE_LIMIT, clamp, productSearchName } from '@/utils/seo'
import type { IBreadcrumb } from '@/utils/jsonLd'
import { CERTIFICATES_NAME, CERTIFICATES_PATH } from '@/utils/certificatePaths'
import { productPath } from '@/utils/productPages'

/**
 * Подарочные сертификаты на сайте: страница списка и страница дизайна
 * (`/catalog/{slug}`, у которого `kind === 'GIFT_CERTIFICATE'`).
 *
 * Модуль чистый, как `productPages.ts`: его читают обе страницы и тесты.
 */

export { CERTIFICATES_NAME, CERTIFICATES_PATH }

/**
 * «Как это работает» - одно пояснение на странице списка и на странице дизайна:
 * два экземпляра текста про один процесс рано или поздно разошлись бы.
 */
export const CERTIFICATE_HOW_IT_WORKS =
  'Сертификат оформляется заявкой, как и обычный заказ. После оплаты код придёт в Telegram-боте - перешлите его тому, кому дарите. Код действует 3 месяца с момента оплаты: его вводят в поле промокода при оформлении заявки.'

/** Страница дизайна - сертификат или обычный товар. */
export const isCertificate = (product: Pick<IProduct, 'kind'>): boolean =>
  product.kind === 'GIFT_CERTIFICATE'

/** Номиналы дизайна: варианты с суммой, в порядке API (по возрастанию). */
export const certificateFaceValues = (product: IProduct): ICertificateFaceValue[] =>
  product.variants.flatMap(variant =>
    variant.faceValueCents === null || variant.faceValueCents === undefined
      ? []
      : [{ id: variant.id, faceValueCents: variant.faceValueCents, inStock: variant.inStock }]
  )

/** Товар страницы дизайна в виде, который читают виджеты сертификатов. */
export const certificateFromProduct = (product: IProduct): IPublicCertificate => ({
  id: product.id,
  name: product.name,
  slug: product.slug,
  description: product.description,
  descriptionHtml: product.descriptionHtml,
  priceCents: product.priceCents,
  inStock: product.inStock,
  faceValues: certificateFaceValues(product),
  images: product.images,
})

/**
 * Номинал, выбранный на странице: явный выбор человека, иначе вариант из адреса
 * (`?variant=`, его пишет сама страница при выборе), иначе первый в наличии. Кончившийся
 * номинал не выбирается: кнопка на нём была бы мёртвой.
 */
export const effectiveFaceValueId = (
  faceValues: readonly ICertificateFaceValue[],
  chosenId: string | null,
  queryId: string | null
): string | null => {
  const available = faceValues.filter(faceValue => faceValue.inStock)

  return (
    [chosenId, queryId].find(id => available.some(faceValue => faceValue.id === id)) ??
    available[0]?.id ??
    null
  )
}

/** Крошки дизайна: «Главная / Подарочные сертификаты / {Дизайн}». */
export const certificateBreadcrumbs = (product: Pick<IProduct, 'name' | 'slug'>): IBreadcrumb[] => [
  { name: 'Главная', path: '/' },
  { name: CERTIFICATES_NAME, path: CERTIFICATES_PATH },
  { name: product.name, path: productPath(product.slug) },
]

const priceLabel = (product: IProduct): string => {
  const values = certificateFaceValues(product).map(faceValue => faceValue.faceValueCents)

  return `${values.length > 1 ? 'от ' : ''}${formatPrice(Math.min(...values, product.priceCents))}`
}

/** Название уже называет сертификат - второй раз слово в заголовке не нужно. */
const mentionsCertificate = (name: string): boolean => /сертификат/iu.test(name)

/**
 * Заголовок: `{название} - подарочный сертификат | Sululu`. Лесенка по длине:
 * сначала уходит `| Sululu`, название не режется никогда. Слово «сертификат»
 * не дописывается, если оно уже есть в названии.
 */
export const certificateTitle = (product: IProduct): string => {
  const name = productSearchName(product)
  const label = mentionsCertificate(name) ? name : `${name} - подарочный сертификат`
  const variants = [`${label} | ${SITE_NAME}`, label]

  return variants.find(variant => variant.length <= TITLE_LIMIT) ?? label
}

const CERTIFICATE_DESCRIPTION_TAIL =
  'Оплата переводом, код придёт в Telegram-боте - его можно переслать тому, кому дарите.'

/**
 * Описание: голова с названием и ценой, затем хвост про оплату. Хвост
 * дописывается, только если всё помещается в 160 знаков, иначе остаётся одна
 * голова, обрезанная по границе слова.
 */
export const certificateDescription = (product: IProduct): string => {
  const name = productSearchName(product)
  const head = mentionsCertificate(name)
    ? `${name} от ${SITE_NAME}, ${priceLabel(product)}.`
    : `${name}: подарочный сертификат ${SITE_NAME}, ${priceLabel(product)}.`
  const withTail = `${head} ${CERTIFICATE_DESCRIPTION_TAIL}`

  return withTail.length <= DESCRIPTION_LIMIT ? withTail : clamp(head, DESCRIPTION_LIMIT)
}
