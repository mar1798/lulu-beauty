import type { IProduct, IProductImage } from '../types'
import { formatVariant, imageFitsVariant } from './variants'

/**
 * Марка и название одной строкой: «B:Lab 9:1 Perfect Balance Toner». Марку не
 * повторяем, если название уже с неё начинается, — то же правило, что у
 * заголовка страницы (`productFullName` в `apps/website/src/utils/seo.ts`).
 */
export const productBrandedName = (
  product: Pick<IProduct, 'name' | 'brand' | 'brandInfo'>
): string => {
  const brand = (product.brandInfo?.name ?? product.brand ?? '').trim()
  const name = product.name.trim()

  if (brand === '' || name.toLowerCase().startsWith(brand.toLowerCase())) {
    return name
  }

  return `${brand} ${name}`
}

/**
 * Подпись (`alt`) фотографии товара (`SEO_PLAN.md`, 8.4).
 *
 * Поиск по фото сопоставляет снимок покупательницы с нашими фото и знает о
 * товаре ровно то, что написано рядом, — поэтому подпись называет товар:
 * «{марка} {название}», а не первое предложение описания. Если фото привязано
 * метками к одному-единственному варианту (тон «05 Rose», объём 50 мл), к
 * подписи добавляется то, чем он помечен: «Помада Velvet, 05 Rose». Фото без
 * меток или общее для нескольких вариантов — просто марка и название.
 *
 * Подпись, которую владелец написал у фото сам, побеждает: она точнее любой
 * формулы («Тюбик и коробка», «Текстура на руке»).
 */
export const productImageAlt = (
  product: Pick<IProduct, 'name' | 'brand' | 'brandInfo' | 'variants'>,
  image: Pick<IProductImage, 'alt' | 'volumesMl' | 'shades'>
): string => {
  const ownerAlt = image.alt?.trim() ?? ''

  if (ownerAlt !== '') {
    return ownerAlt
  }

  const name = productBrandedName(product)
  const taggedVolumes = (image.volumesMl ?? []).length > 0
  const taggedShades = (image.shades ?? []).length > 0

  if (!taggedVolumes && !taggedShades) {
    return name
  }

  const fitting = product.variants.filter(variant => imageFitsVariant(image, variant))

  if (fitting.length !== 1) {
    return name
  }

  const [only] = fitting
  const label = formatVariant(
    taggedVolumes ? only.volumeMl : null,
    taggedShades ? (only.shade ?? null) : null
  )

  return label === null ? name : `${name}, ${label}`
}
