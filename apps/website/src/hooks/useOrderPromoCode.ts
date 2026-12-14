import { useState } from 'react'
import type { IOrder } from 'widgets/types'
import { messageForError } from '@/services/apiErrors'
import { addMyOrderCertificate, addMyOrderPromoCode } from '@/services/endpoints/orders'
import { normalizeCodeInput } from '@/hooks/usePromoCode'
import { isCertificateShaped } from '@/utils/promoCodeCheck'

/**
 * Промокод и сертификат поданной заявки: ввод и применение.
 *
 * Правила те же, что на оформлении, но отдельной проверки нет: заявка уже есть, и код
 * применяется к ней сразу, как любая её правка. Поле одно на два слота, а ручки две:
 * строка вида `GIFT-XXXX-XXXX` уходит в `POST /orders/{id}/certificate`, остальное - в
 * `/promo-code`. Принятый код хук не хранит - его показывает сама заявка (`order.promoCode`,
 * `order.certificate`). Отказ остаётся под полем: он про введённый код, а не про заявку.
 */

export interface IOrderPromoCodeState {
  value: string
  setValue: (value: string) => void
  isApplying: boolean
  error: string | null
  /** Применить введённый код или переданный (из списка «Ваши промокоды»). */
  apply: (code?: string) => Promise<void>
}

export interface IOrderPromoCodeHandlers {
  /** Код применён: ответ сервера - заявка целиком, `kind` - в какой слот он лёг. */
  onApplied: (order: IOrder, kind: 'PROMO_CODE' | 'CERTIFICATE') => void | Promise<void>
  /** Отказ: заявка на экране могла разойтись с сервером, её перечитывают. */
  onRefused: () => unknown
  /** Спросить перед сертификатом, который снимет акции и скидки; `false` - код не применять. */
  confirmCertificate?: (code: string) => Promise<boolean>
}

export const useOrderPromoCode = (
  order: Pick<IOrder, 'id' | 'revision'> | undefined,
  { onApplied, onRefused, confirmCertificate }: IOrderPromoCodeHandlers
): IOrderPromoCodeState => {
  const [value, setInput] = useState('')
  const [isApplying, setIsApplying] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const setValue = (next: string): void => {
    setInput(next)
    setError(null)
  }

  const apply = async (code?: string): Promise<void> => {
    const normalized = normalizeCodeInput(code ?? value)

    if (order === undefined || normalized === '' || isApplying) {
      return
    }

    setValue(normalized)
    setIsApplying(true)

    const kind = isCertificateShaped(normalized) ? 'CERTIFICATE' : 'PROMO_CODE'

    try {
      if (kind === 'CERTIFICATE' && confirmCertificate && !(await confirmCertificate(normalized))) {
        return
      }

      const updated =
        kind === 'CERTIFICATE'
          ? await addMyOrderCertificate(order.id, order.revision, normalized)
          : await addMyOrderPromoCode(order.id, order.revision, normalized)

      setInput('')
      await onApplied(updated, kind)
    } catch (cause: unknown) {
      setError(
        messageForError(
          cause,
          kind === 'CERTIFICATE' ? 'order.certificate.apply' : 'order.promoCode.apply'
        )
      )
      await onRefused()
    } finally {
      setIsApplying(false)
    }
  }

  return { value, setValue, isApplying, error, apply }
}
