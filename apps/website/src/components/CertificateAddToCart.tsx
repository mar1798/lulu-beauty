import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Button, IconButton, Tooltip } from 'widgets/atoms'
import { useToast } from 'widgets/contexts'
import { IconCart, IconCheck, IconPlus } from 'widgets/svg'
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
 * Ведёт себя как `AddToCartButton`: в карточке (`isCompact`) - круглый «+», на
 * странице дизайна - подписанная кнопка во всю ширину слота. После добавления
 * обе становятся кругом-ссылкой в корзину: галочка на `CONFIRMATION_MS`, затем
 * знак корзины. Количество рядом рисует страница (`CartQuantityStepper`).
 *
 * При закрытом сборе кнопка гаснет с объяснением: `POST /cart/items` ответил бы
 * 409 `no_active_cycle`. Гонку это не закрывает, и отказ сервера показан тостом.
 */
const CLOSED_REASON = 'Сейчас нет открытого сбора - сертификат можно купить, когда он откроется'

/** Сколько круглая кнопка держит галочку после добавления, мс - как в `AddToCartButton`. */
const CONFIRMATION_MS = 1200

export const CertificateAddToCart: React.FC<{
  /** Id варианта-номинала; `null` - номинал не выбран. */
  variantId: string | null
  certificateName: string
  /** Круглая кнопка-иконка, как в карточке товара. */
  isCompact?: boolean
}> = ({ variantId, certificateName, isCompact = false }) => {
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
  /** Номинал положили только что - круглая кнопка держит галочку. */
  const [isConfirming, setIsConfirming] = useState(false)

  const isInCart = variantId !== null && cart?.items.some(item => item.variantId === variantId)

  useEffect(() => {
    if (!isConfirming) {
      return
    }

    const timer = window.setTimeout(() => setIsConfirming(false), CONFIRMATION_MS)

    return () => window.clearTimeout(timer)
  }, [isConfirming])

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
        setIsConfirming(true)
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

  if (isInCart === true) {
    return (
      <span ref={wrapperRef} className={styles.wrapper}>
        <IconButton
          icon={
            <span key={isConfirming ? 'check' : 'cart'} className={styles.iconSwap}>
              {isConfirming ? <IconCheck /> : <IconCart />}
            </span>
          }
          label={`${isConfirming ? 'Добавлено' : 'В корзине'} - перейти в корзину: ${certificateName}`}
          variant="solid"
          /* На странице дизайна круг ровняется по высоте строки действий (52px). */
          size={isCompact ? 'md' : 'lg'}
          link={{ href: '/cart' }}
        />
      </span>
    )
  }

  const onClick = (): void => {
    void add()
  }

  const button = isCompact ? (
    <IconButton
      icon={<IconPlus />}
      label={`В корзину: ${certificateName}`}
      variant="primary"
      size="md"
      disabled={variantId === null}
      unavailableReason={reason}
      onClick={onClick}
    />
  ) : (
    <Button
      size="lg"
      isFullWidth={true}
      disabled={variantId === null}
      unavailableReason={reason}
      onClick={onClick}
    >
      В корзину
    </Button>
  )

  // Подсказка только когда есть что объяснять, как у `AddToCartButton`.
  return (
    <span ref={wrapperRef} className={isCompact ? styles.wrapper : styles.wrapperBlock}>
      {reason === null ? (
        button
      ) : (
        <Tooltip content={reason} isBlock={!isCompact}>
          {button}
        </Tooltip>
      )}
    </span>
  )
}
