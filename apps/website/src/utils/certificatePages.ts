import type {
  ICertificateFaceValue,
  ICertificateGuideProps,
  IProduct,
  IPublicCertificate,
} from 'widgets/types'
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

/** Короткое «как это работает» под номиналами на странице дизайна. */
export const CERTIFICATE_HOW_IT_WORKS =
  'Сертификат оформляется заявкой, как и обычный заказ. После оплаты код придёт в Telegram-боте - перешлите его тому, кому дарите. Код действует 3 месяца с момента оплаты: его вводят в поле промокода при оформлении заявки.'

/** Подзаголовок страницы «Сертификаты» под H1. */
export const CERTIFICATES_TAGLINE = 'Подарок, с которым сложно ошибиться🤍'

/** Вводный абзац над дизайнами на странице «Сертификаты». */
export const CERTIFICATES_INTRO =
  'Выберите номинал сертификата и добавьте его в корзину. Получатель сможет самостоятельно выбрать любимые средства на Sululu.store'

/** Якорь пояснения: на него ведёт «Подробнее» из вводного абзаца. */
export const CERTIFICATES_GUIDE_ID = 'how-it-works'

/** Пояснение под дизайнами на странице «Сертификаты»: текст владельца (14.12.2026), дословно. */
export const CERTIFICATES_GUIDE: ICertificateGuideProps = {
  sections: [
    {
      title: 'Как приобрести сертификат?',
      steps: [
        'Выберите подходящий номинал сертификата из предложенных',
        'Добавьте его в корзину и оформите заявку, как обычный заказ',
        'После оплаты уникальный код сертификата придёт вам через Telegram-бота',
        'Перешлите полученный код человеку, которому хотите сделать подарок',
      ],
    },
    {
      title: 'Как воспользоваться сертификатом?',
      note: 'Для того чтобы воспользоваться сертификатом обязательно нужно зарегистрироваться на сайте через телеграм',
      steps: [
        'Перейдите на Sululu.store и выберите понравившиеся товары',
        'Добавьте их в корзину и перейдите к оформлению заявки',
        'Введите код сертификата в поле «Промокод»',
        'Сумма сертификата автоматически учтётся при оформлении заказа',
      ],
    },
    {
      title: 'Важно знать',
      points: [
        'Сертификат действует 3 месяца с момента приобретения',
        'Код можно использовать при оформлении заявки на сайте Sululu.store',
        'Сертификат можно подарить любому человеку - достаточно переслать ему код',
        'Если сумма заказа превышает номинал сертификата, разницу необходимо доплатить',
        'Сертификат не требует физической доставки - всё происходит онлайн',
        'Купленный сертификат будет отображаться в профиле в разделе "Промокоды"',
      ],
    },
  ],
  closing: ['Дарите возможность выбрать то, что действительно хочется!', 'С заботой, Sululu♡'],
}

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
