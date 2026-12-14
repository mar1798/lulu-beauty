import { useCallback } from 'react'
import { useConfirm } from 'widgets/contexts'
import type { ICartPromotions, IOrder, IPromotionRef } from 'widgets/types'
import { lostDiscounts } from 'widgets/utils'
import {
  previewMyOrderEdit,
  type IOrderCertificateTarget,
  type IOrderEditTarget,
} from '@/services/endpoints/orders'

/**
 * Что из скидок снимет правка покупателя — зеркало `_customer_changed` в API.
 *
 * Скидку магазин давал на заявку в том составе, какой видел. Любая правка
 * покупателя снимает скидку на всю заявку, а правка строки — ещё и скидку
 * этой строки (строки, которых правка не касается, свою сохраняют).
 *
 * `itemIds` — строки, которые правка меняет; пусто, если затронута только
 * заявка целиком (новый объём, которого в ней ещё нет). Возвращает текст
 * предупреждения или `null`, если снимать нечего.
 */
export const discountLoss = (order: IOrder, itemIds: readonly string[]): string | null => {
  const lost = lostDiscounts(order, itemIds)

  if (lost.length === 0) {
    return null
  }

  const subject =
    lost.length > 1 ? `${lost.slice(0, -1).join(', ')} и ${lost[lost.length - 1]}` : lost[0]
  const isMany = lost.length > 1

  return (
    `${subject.charAt(0).toUpperCase()}${subject.slice(1)} ` +
    `${isMany ? 'будут сняты' : 'будет снята'} - магазин давал ${isMany ? 'их' : 'её'} ` +
    'на прежний состав заявки'
  )
}

/**
 * Акции, которые правка снимет с заявки, - словами для диалога подтверждения.
 *
 * Какие именно, решает сервер (`lostPromotions` в `POST /orders/{id}/edit-preview`):
 * условия акций и их порядок остаются у него, сайт только называет их.
 */
export const promotionLoss = (lost: readonly Pick<IPromotionRef, 'title'>[]): string | null => {
  const titles = lost.map(entry => `«${entry.title}»`)

  if (titles.length === 0) {
    return null
  }

  if (titles.length === 1) {
    return `Акция ${titles[0]} перестанет действовать - условия больше не выполняются`
  }

  return `Акции ${titles.slice(0, -1).join(', ')} и ${titles[titles.length - 1]} перестанут действовать - условия больше не выполняются`
}

/**
 * Что правка отнимет у заявки по версии сервера. Осечка запроса молчит: это
 * предупреждение, а не решение, и сама правка ответит на всё, что действительно
 * неверно (устаревшая `revision`, закрытый сбор). Заявке без акций спрашивать
 * не о чем - запроса нет.
 *
 * Правки считаются каждая от текущей заявки, а не друг от друга (предпросмотр
 * ничего не сохраняет), и результат объединяется по акции.
 */
export const lostPromotions = async (
  order: IOrder,
  edits: readonly (IOrderEditTarget | IOrderCertificateTarget)[]
): Promise<IPromotionRef[]> => {
  if (order.promotions.length === 0 || edits.length === 0) {
    return []
  }

  const results = await Promise.allSettled(
    edits.map(edit => previewMyOrderEdit(order.id, order.revision, edit))
  )
  const lost = new Map<string, IPromotionRef>()

  for (const result of results) {
    if (result.status === 'fulfilled') {
      for (const entry of result.value.lostPromotions) {
        lost.set(entry.promotionId, entry)
      }
    }
  }

  return [...lost.values()]
}

/** Строки, к которым прибавятся эти объёмы: тот же объём сливается со своей строкой. */
export const linesOfVariants = (order: IOrder, variantIds: readonly string[]): string[] =>
  order.items
    .filter(item => item.variantId !== null && variantIds.includes(item.variantId))
    .map(item => item.id)

/**
 * Подтверждение правки, которая снимет скидку или акцию. Если снимать нечего,
 * спрашивать не о чем — сразу `true`.
 *
 * Скидки владельца считает зеркало на клиенте (`discountLoss`), акции - сервер:
 * `edits` описывает правку так же, как `POST /orders/{id}/edit-preview` (строка и
 * новое количество, `0` - убрать; либо добавляемый объём). Без `edits` акции не
 * проверяются - так звали хук до акций.
 */
export const useDiscountLossConfirm = (): ((
  order: IOrder,
  itemIds: readonly string[],
  edits?: readonly IOrderEditTarget[]
) => Promise<boolean>) => {
  const { confirm } = useConfirm()

  return useCallback(
    async (
      order: IOrder,
      itemIds: readonly string[],
      edits: readonly IOrderEditTarget[] = []
    ): Promise<boolean> => {
      const loss = [discountLoss(order, itemIds), promotionLoss(await lostPromotions(order, edits))]
        .filter((line): line is string => line !== null)
        .join('. ')

      if (loss === '') {
        return true
      }

      return confirm({
        title: 'Изменить заявку?',
        description: loss,
        confirmLabel: 'Изменить',
        cancelLabel: 'Не менять',
        tone: 'danger',
      })
    },
    [confirm]
  )
}

const listed = (items: readonly string[]): string =>
  items.length > 1 ? `${items.slice(0, -1).join(', ')} и ${items[items.length - 1]}` : items[0]

/**
 * Что сертификат снимет с поданной заявки: акции и их подарки, скидки владельца.
 * Промокод остаётся. Акции называет сервер (`lostPromotions`), подарки - те, что
 * держались на потерянных акциях, скидки владельца - все, на заявку и на строки:
 * с сертификатом их не бывает. Возвращает текст предупреждения или `null`.
 */
export const certificateLoss = (
  order: IOrder,
  lost: readonly Pick<IPromotionRef, 'promotionId' | 'title'>[]
): string | null => {
  const lostIds = new Set(lost.map(entry => entry.promotionId))
  const orderPromotionIds = new Set(
    order.promotions
      .filter(entry => entry.promotionId !== null && lostIds.has(entry.promotionId))
      .map(entry => entry.id)
  )
  const gifts = order.gifts
    .filter(gift => orderPromotionIds.has(gift.orderPromotionId))
    .map(gift => `«${gift.title}»`)
  const parts = [
    ...(lost.length > 0
      ? [`${lost.length > 1 ? 'акции' : 'акция'} ${listed(lost.map(entry => `«${entry.title}»`))}`]
      : []),
    ...(gifts.length > 0 ? [`${gifts.length > 1 ? 'подарки' : 'подарок'} ${listed(gifts)}`] : []),
    ...lostDiscounts(
      order,
      order.items.map(item => item.id)
    ),
  ]

  if (parts.length === 0) {
    return null
  }

  return `Будут сняты: ${parts.join(', ')}. С сертификатом акции и скидки не действуют, промокод останется`
}

/**
 * Что сертификат отнимет у корзины на оформлении: акции корзины (с сертификатом
 * заявка их не получает, остаётся промокод - см. `checkoutAmounts`). Подарки названы
 * всегда: в `applied` лежат только подарки акций, а подарки промокода приходят отдельно
 * и сохраняются.
 */
export const checkoutCertificateLoss = (promotions: ICartPromotions): string | null => {
  if (promotions.applied.length === 0) {
    return null
  }

  const titles = promotions.applied.map(entry => `«${entry.title}»`)
  const gifts = promotions.applied.flatMap(entry => entry.gifts.map(gift => `«${gift.title}»`))

  return (
    `Не будут действовать: ${promotions.applied.length > 1 ? 'акции' : 'акция'} ${listed(titles)}` +
    `${gifts.length > 0 ? `, ${gifts.length > 1 ? 'подарки' : 'подарок'} ${listed(gifts)}` : ''}. ` +
    'Заявка с сертификатом акций не получает, промокод останется'
  )
}

/**
 * Подтверждение применения сертификата к поданной заявке. Что потеряется, говорит
 * `edit-preview` с `certificateCode` (акции) и сама заявка (скидки владельца); если
 * терять нечего, спрашивать не о чем - сразу `true`.
 */
export const useCertificateLossConfirm = (): ((
  order: IOrder,
  code: string
) => Promise<boolean>) => {
  const { confirm } = useConfirm()

  return useCallback(
    async (order: IOrder, code: string): Promise<boolean> => {
      const loss = certificateLoss(order, await lostPromotions(order, [{ certificateCode: code }]))

      if (loss === null) {
        return true
      }

      return confirm({
        title: 'Применить сертификат?',
        description: loss,
        confirmLabel: 'Применить',
        cancelLabel: 'Не применять',
        tone: 'danger',
      })
    },
    [confirm]
  )
}

/** То же на оформлении: код ещё не в слоте, и корзина решает, стоит ли его туда класть. */
export const useCheckoutCertificateConfirm = (): ((
  promotions: ICartPromotions
) => Promise<boolean>) => {
  const { confirm } = useConfirm()

  return useCallback(
    async (promotions: ICartPromotions): Promise<boolean> => {
      const loss = checkoutCertificateLoss(promotions)

      if (loss === null) {
        return true
      }

      return confirm({
        title: 'Применить сертификат?',
        description: loss,
        confirmLabel: 'Применить',
        cancelLabel: 'Не применять',
        tone: 'danger',
      })
    },
    [confirm]
  )
}
