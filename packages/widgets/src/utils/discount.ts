import type { DiscountKind, IAdminOrderEditLine, IOrder, IOrderItem } from '../types'
import { formatPrice } from './money'
import { lineName } from './variants'

/**
 * Скидки админа — только то, как их назвать.
 *
 * Во что скидка обходится в деньгах, считает один бэкенд
 * (`apps/api/app/orders/discounts.py`): суммы приходят в ответе API уже со
 * скидками, а окно скидки спрашивает будущую сумму у
 * `POST /admin/orders/{id}/discount/preview`. Второй копии арифметики здесь
 * нет и быть не должно — она обязана совпадать до тыйына, а две копии рано или
 * поздно разойдутся.
 */

export const MAX_DISCOUNT_PERCENT = 100

/** `MAX_DISCOUNT_NOTE_LENGTH` бэкенда. */
export const DISCOUNT_NOTE_MAX_LENGTH = 500

/** «10%» или «500 сом» — скидка так, как её задали, а не во что она обошлась. */
export const formatDiscount = (kind: DiscountKind, value: number): string =>
  kind === 'PERCENT' ? `${value}%` : formatPrice(value)

/** Строка - подарочный сертификат: скидку на неё API не даёт (`409 line_not_discountable`). */
export const isCertificateItem = (item: Pick<IOrderItem, 'productFaceValueCents'>): boolean =>
  item.productFaceValueCents != null

/**
 * Заявка из одних сертификатов: на оплате она сама становится «Выдана», и владелец
 * может отменить её даже после этого - физически ничего не выдавалось.
 */
export const isCertificatesOnly = (order: Pick<IOrder, 'items'>): boolean =>
  order.items.length > 0 && order.items.every(isCertificateItem)

/**
 * Есть ли у заявки, на что дать скидку: хоть одна строка - не сертификат.
 * У заявки из одних сертификатов нет ни строки, ни «всей заявки» (скидка на
 * заявку снимается только с товаров).
 */
export const hasDiscountableItems = (order: Pick<IOrder, 'items'>): boolean =>
  order.items.some(item => !isCertificateItem(item))

/** Стоит ли на заявке или на её строке скидка - её можно снять, даже если новую дать нельзя. */
export const hasAnyDiscount = (order: Pick<IOrder, 'discountKind' | 'items'>): boolean =>
  order.discountKind !== null || order.items.some(item => item.discountKind !== null)

/** Строки, которых правка состава касается: убранные и с другим количеством. */
export const editedItemIds = (
  order: Pick<IOrder, 'items'>,
  lines: readonly Pick<IAdminOrderEditLine, 'itemId' | 'quantity'>[]
): string[] =>
  order.items
    .filter(item => lines.find(line => line.itemId === item.id)?.quantity !== item.quantity)
    .map(item => item.id)

/**
 * Скидки, которые снимет правка состава, — названиями: «скидка 10% на всю
 * заявку», «скидка 500 сом на «Крем»». Правило одно для покупателя и для
 * админа (`_customer_changed` и `edit_by_admin` в API): скидка на заявку
 * снимается при любой правке, скидка строки — когда правка касается этой
 * строки (`itemIds`). Пусто — снимать нечего.
 */
export const lostDiscounts = (
  order: Pick<IOrder, 'discountKind' | 'discountValue' | 'items'>,
  itemIds: readonly string[]
): string[] => {
  const lost: string[] = []

  if (order.discountKind !== null && order.discountValue !== null) {
    lost.push(`скидка ${formatDiscount(order.discountKind, order.discountValue)} на всю заявку`)
  }

  for (const item of order.items) {
    if (itemIds.includes(item.id) && item.discountKind !== null && item.discountValue !== null) {
      lost.push(
        `скидка ${formatDiscount(item.discountKind, item.discountValue)} на «${lineName(item)}»`
      )
    }
  }

  return lost
}
