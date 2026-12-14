interface IMaybeCertificate {
  productFaceValueCents?: number | null
}

/**
 * Позиции корзины, которые можно перенести в открытую заявку.
 *
 * Подарочный сертификат (позиция с номиналом) в поданную заявку не добавляется -
 * бэкенд отвечает `product_kind_mismatch`. Он остаётся в корзине и оформляется
 * отдельной заявкой.
 */
export const movableCartItems = <T extends IMaybeCertificate>(items: readonly T[]): T[] =>
  items.filter(item => item.productFaceValueCents == null)
