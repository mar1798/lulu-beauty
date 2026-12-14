import type { IAdminOrder, IAdminOrderEditLine, IOrderItem } from 'widgets/types'

/**
 * Чистые куски правки состава чужой заявки (`useAdminOrderEdit`): строка из
 * позиции заявки и тело запроса из черновика.
 */

/** Сертификат оплаченной заявки заморожен: его количество и удаление - только отзывом. */
export const isFrozenItem = (order: Pick<IAdminOrder, 'paidAt'>, item: IOrderItem): boolean =>
  order.paidAt !== null && item.productFaceValueCents != null

/** Строка заявки, как она есть, - исходная точка правки. */
export const lineOf = (item: IOrderItem, isFrozen = false): IAdminOrderEditLine => ({
  key: item.id,
  itemId: item.id,
  variantId: item.variantId,
  productName: item.productName,
  productSlug: item.productSlug,
  productImageUrl: item.productImageUrl,
  productBrand: item.productBrand,
  productVolumeMl: item.productVolumeMl,
  productShade: item.productShade ?? null,
  productFaceValueCents: item.productFaceValueCents ?? null,
  priceCents: item.productPriceCents,
  quantity: item.quantity,
  // Ключ только у замороженных: у остальных строк пропсы остаются прежними.
  ...(isFrozen ? { isFrozen: true } : {}),
})

export const linesOf = (order: IAdminOrder): IAdminOrderEditLine[] =>
  order.items.map(item => lineOf(item, isFrozenItem(order, item)))

/**
 * Тело запроса `PATCH`: замороженные строки уходят с исходным
 * количеством, что бы ни лежало в черновике. Из черновика они не убираются
 * (`useAdminOrderEdit`), так что и из `items` не пропадают.
 */
export const editRequestItems = (
  order: IAdminOrder,
  lines: IAdminOrderEditLine[]
): { itemId: string; quantity: number }[] => {
  return lines.flatMap(line => {
    if (line.itemId === null) {
      return []
    }

    const original = order.items.find(item => item.id === line.itemId)

    return [
      {
        itemId: line.itemId,
        quantity:
          original !== undefined && isFrozenItem(order, original)
            ? original.quantity
            : line.quantity,
      },
    ]
  })
}
