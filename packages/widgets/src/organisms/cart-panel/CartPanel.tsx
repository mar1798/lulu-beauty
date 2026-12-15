import clsx from 'clsx'
import { type FC } from 'react'
import type { IBasicStyling, ICartPanelProps } from '../../types'
import { Alert } from '../../atoms/alert'
import { Button } from '../../atoms/button'
import { Divider } from '../../atoms/divider'
import { Price } from '../../atoms/price'
import { Skeleton } from '../../atoms/skeleton'
import { Text } from '../../atoms/text'
import { DeadlineCountdown } from '../../molecules/deadline-countdown'
import { GiftLine } from '../../molecules/gift-line'
import { ItemRow } from '../../molecules/item-row'
import { PromotionLines } from '../../molecules/promotion-lines'
import { cartPayableCents, giftSource } from '../../utils/promotion'
import { lineName } from '../../utils/variants'
import * as styles from './CartPanel.css'

/**
 * Корзина: позиции слева, итог и переход к оформлению справа.
 *
 * Дедлайн показывается прямо в итоге, а не где-то в шапке: после закрытия
 * сбора оформить корзину уже нельзя, а несохранённые товары уезжают в
 * избранное — это и есть главное, что человек должен видеть рядом с кнопкой.
 *
 * Пустая корзина и «сбора нет» — разные состояния и разные подсказки.
 *
 * Акции приходят в `cart.promotions` готовыми: подарки идут строками после
 * позиций (они не позиции - их нельзя ни править, ни убрать), скидки - строками
 * итога, а «ещё N сом до акции» - над итогом. Сумма к оплате берётся с сервера;
 * пока скидок нет, это обычный `totalCents`, который клиент двигает
 * оптимистично.
 */

const DEFAULT_SKELETON_ROWS = 2

export const CartPanel: FC<ICartPanelProps & IBasicStyling> = ({
  cart,
  buildProductHref,
  buildPromotionHref,
  onQuantityChange,
  onRemove,
  onCheckout,
  checkoutLabel = 'Оформить заявку',
  checkoutNote,
  isLoading = false,
  skeletonRows = DEFAULT_SKELETON_ROWS,
  isBusy = false,
  isItemBusy,
  error,
  emptyState,
  className,
}) => {
  /*
    Скелетон повторяет раскладку корзины (позиции + итог сбоку), а не
    подменяет её спиннером: иначе после ответа страница перекладывается
    целиком, и человек теряет место, куда собирался нажать.
  */
  if (isLoading) {
    return (
      <div className={clsx(styles.container, className)} aria-busy={true}>
        <div className={styles.items}>
          {Array.from({ length: skeletonRows }, (_, index) => (
            // eslint-disable-next-line react/no-array-index-key
            <div key={index} className={styles.skeletonRow}>
              {/* Ширина пропсом, а не классом: `Skeleton` ставит её инлайном. */}
              <Skeleton shape="block" width={64} className={styles.skeletonThumb} />

              <div className={styles.skeletonLines}>
                <Skeleton width="60%" />
                <Skeleton width="35%" height={14} />
              </div>
            </div>
          ))}
        </div>

        <div className={styles.summary}>
          <Skeleton width="50%" height={20} />
          <Skeleton width="100%" height={14} />
          <Divider />
          <Skeleton width="40%" height={24} />
          <Skeleton shape="block" width="100%" height={48} />
        </div>
      </div>
    )
  }

  if (cart === null || cart.items.length === 0) {
    /*
      Ошибка важнее пустого состояния: не загрузившаяся корзина иначе выдаёт
      себя за пустую, и человек идёт собирать её заново вместо того, чтобы
      повторить загрузку.
    */
    return error !== undefined && error !== null ? (
      <Alert tone="danger" title="Не получилось">
        {error}
      </Alert>
    ) : (
      <>{emptyState}</>
    )
  }

  const hasCycle = cart.cycleId !== null
  const { promotions } = cart
  const hasDiscount = promotions.discountCents > 0

  return (
    <div className={clsx(styles.container, className)}>
      <div className={styles.items}>
        {cart.items.map(item => (
          <ItemRow
            key={item.variantId}
            item={item}
            href={buildProductHref(item.productSlug)}
            /*
              Количество на время своего же запроса не гаснет (`isQuantityBusy`
              не передан): оно меняется оптимистично, а запросы уходят по
              очереди — быстрые нажатия должны складываться (2 → 3 → 4), а не
              пропадать под курсором вместе с подсветкой кнопок.
            */
            isBusy={isItemBusy === undefined ? isBusy : isItemBusy(item.variantId)}
            removeLabel={`Убрать из корзины: ${lineName(item)}`}
            onQuantityChange={quantity => onQuantityChange(item.variantId, quantity)}
            onRemove={() => onRemove(item.variantId)}
          />
        ))}

        {promotions.gifts.map((gift, index) => (
          <GiftLine
            // Подарок не имеет id; одинаковые по содержимому различает порядок в ответе.
            // eslint-disable-next-line react/no-array-index-key
            key={`${gift.title}-${index}`}
            gift={gift}
            note={giftSource(promotions, gift) ?? undefined}
          />
        ))}
      </div>

      <div className={styles.summary}>
        {error !== undefined && error !== null && (
          <Alert tone="danger" title="Не получилось">
            {error}
          </Alert>
        )}

        {/* Без сбора в корзине бывают только сертификаты: дедлайна у такой заявки нет. */}
        {hasCycle && <DeadlineCountdown deadlineAt={cart.cycleDeadlineAt} />}

        <PromotionLines
          promotions={promotions}
          kind="hints"
          buildPromotionHref={buildPromotionHref}
        />

        <Divider />

        {hasDiscount && (
          <>
            <div className={styles.subtotalRow}>
              <Text size="sm" tone="secondary" as="span">
                Товары
              </Text>
              <Text size="sm" tone="secondary" as="span">
                <Price priceCents={cart.totalCents} size="sm" />
              </Text>
            </div>

            <PromotionLines
              promotions={promotions}
              kind="discounts"
              buildPromotionHref={buildPromotionHref}
            />
          </>
        )}

        <div className={styles.totalRow}>
          <Text weight="medium">Итого</Text>
          <Price priceCents={cartPayableCents(cart)} size="lg" />
        </div>

        {/*
          Кнопка не реагирует на запросы по отдельным позициям: изменение
          количества применяется оптимистично, и гасить из-за него переход к
          оформлению — значит мигать кнопкой на каждое нажатие `−`/`+`. Ждёт
          она только изменения состава целиком (`isBusy`, см. тип).
        */}
        <Button isFullWidth={true} disabled={isBusy} onClick={onCheckout}>
          {checkoutLabel}
        </Button>

        <Text size="sm" tone="muted">
          {checkoutNote ??
            (hasCycle
              ? 'Оплата не проводится: после закрытия сбора мы подтвердим заявку в Telegram'
              : 'Оплата не проводится: это заявка, которую мы подтвердим в ближайшее время')}
        </Text>
      </div>
    </div>
  )
}
