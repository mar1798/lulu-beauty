import React, { useCallback, useEffect, useRef } from 'react'
import { Button, Tooltip } from 'widgets/atoms'
import { useToast } from 'widgets/contexts'
import { useCart } from '@/contexts/CartContext'
import { useActiveCycle } from '@/hooks/useActiveCycle'
import * as styles from '@/styles/cartButton.css'

/**
 * «В корзину» для дизайна сертификата.
 *
 * Тот же путь, что у `AddToCartButton` (`CartContext.addItem`, гость кладёт без
 * входа), но для варианта-номинала и без сердца «в избранное»: сертификат в
 * избранное не сохраняется. Количество всегда одна штука - больше набирают в
 * корзине.
 *
 * При закрытом сборе кнопка гаснет с объяснением: `POST /cart/items` ответил бы
 * 409 `no_active_cycle`. Гонку это не закрывает, и отказ сервера показан тостом.
 */
const CLOSED_REASON = 'Сейчас нет открытого сбора - сертификат можно купить, когда он откроется'

export const CertificateAddToCart: React.FC<{
  /** Id варианта-номинала; `null` - номинал не выбран. */
  variantId: string | null
  certificateName: string
}> = ({ variantId, certificateName }) => {
  const { cart, addItem, isItemBusy } = useCart()
  const { isClosed } = useActiveCycle()
  const { notify, announce } = useToast()
  const isRunning = useRef(false)
  /**
   * «В корзину» по успеху меняется на ссылку, прежний узел исчезает вместе с
   * фокусом. Флаг ставит успешное добавление, эффект переводит фокус на ссылку
   * (так же, как в `AddToCartButton`).
   */
  const wrapperRef = useRef<HTMLSpanElement>(null)
  const shouldRefocus = useRef(false)

  const isInCart = variantId !== null && cart?.items.some(item => item.variantId === variantId)

  useEffect(() => {
    if (!isInCart || !shouldRefocus.current) {
      return
    }

    shouldRefocus.current = false
    wrapperRef.current?.querySelector<HTMLElement>('a, button')?.focus()
  }, [isInCart])

  const add = useCallback(async (): Promise<void> => {
    if (variantId === null || isRunning.current || isItemBusy(variantId)) {
      return
    }

    isRunning.current = true

    try {
      const result = await addItem(variantId, 1, 'cart.add.certificate')

      if (result.ok) {
        shouldRefocus.current = wrapperRef.current?.contains(document.activeElement) === true
        announce(`Сертификат «${certificateName}» добавлен в корзину`)
      } else {
        notify({
          tone: 'danger',
          title: 'Сертификат не добавлен',
          description: result.error ?? 'Попробуйте ещё раз или обновите страницу',
        })
      }
    } finally {
      isRunning.current = false
    }
  }, [addItem, isItemBusy, variantId, certificateName, notify, announce])

  const reason = variantId !== null && isClosed ? CLOSED_REASON : null

  const button = (
    <Button
      disabled={variantId === null}
      unavailableReason={reason}
      onClick={() => {
        void add()
      }}
    >
      В корзину
    </Button>
  )

  // Подсказка только когда есть что объяснять, как у `AddToCartButton`.
  return (
    <span ref={wrapperRef} className={styles.wrapper}>
      {isInCart === true ? (
        <Button variant="secondary" link={{ href: '/cart' }}>
          В корзине - перейти
        </Button>
      ) : reason === null ? (
        button
      ) : (
        <Tooltip content={reason}>{button}</Tooltip>
      )}
    </span>
  )
}
