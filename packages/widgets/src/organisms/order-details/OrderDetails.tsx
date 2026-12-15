import clsx from 'clsx'
import { type FC, type ReactNode, useState } from 'react'
import type { IBasicStyling, IOrderDetailsProps } from '../../types'
import { formatDateTime } from '../../utils/datetime'
import { formatDiscount } from '../../utils/discount'
import { pluralize } from '../../utils/plural'
import { lineName } from '../../utils/variants'
import {
  PROMO_CODE_STATUS_LABELS,
  describePromoCodeConditions,
  describePromoCodeRewards,
} from '../../utils/promotion'
import { Alert } from '../../atoms/alert'
import { AppLink } from '../../atoms/app-link'
import { Button } from '../../atoms/button'
import { Divider } from '../../atoms/divider'
import { Heading } from '../../atoms/heading'
import { Price, formatPrice } from '../../atoms/price'
import { Skeleton } from '../../atoms/skeleton'
import { Text } from '../../atoms/text'
import { Textarea } from '../../atoms/textarea'
import { ITEM_FORMS, orderNumber } from '../../molecules/order-card'
import { GiftLine } from '../../molecules/gift-line'
import { ItemRow } from '../../molecules/item-row'
import { OrderStatusBadge } from '../../molecules/order-status-badge'
import * as styles from './OrderDetails.css'

/**
 * Поданная заявка — со стороны покупателя.
 *
 * Правка доступна, пока сбор открыт и владелец не увёл заявку из «Ожидает
 * подтверждения»: это `order.isEditable`, считает его бэкенд. Одного флага
 * мало — нужны ещё обработчики: та же карточка без них рендерится в режиме
 * чтения. Цены позиций становятся снимком с момента подтверждения: пока
 * заявка ждёт его, каталожная переоценка протаскивается в неё бэкендом
 * (`OrderService.reprice_product`), а правка количества цену не трогает;
 * товар, добавленный позже (слот `addItem`), встаёт по цене на момент
 * добавления.
 *
 * Отмена — не правка, и висит она на своём флаге (`order.isCancellable`): против
 * неподтверждённой заявки ничего не куплено, поэтому отозвать её можно и из
 * закрытого сбора, а не только до дедлайна. Пока флаг был один, у такой заявки
 * не оставалось ни одного действия — бейдж «Ожидает подтверждения» стоял тот
 * же, что у живой, а под ним было пусто. Почему она ждёт, говорит
 * `order.pendingStage` — тоже с бэкенда, тоже от часов сбора.
 *
 * На `UNFULFILLED` кнопок снова нет, и это уже не молчание: заявку закупка
 * прошла мимо, отвечать по ней магазину, и подпись раздела прямо это говорит —
 * вместе с адресом, куда написать. Отменять там нечего, отменяют то, что ещё
 * может состояться.
 *
 * Свою отмену покупатель может отозвать ровно в том же окне
 * (`order.isRestorable`), иначе промах мышью просто переносил бы тупик на шаг
 * дальше. Отменённая заявка
 * сохраняет состав, поэтому возврат ничего не пересобирает — он меняет только
 * статус. Отмену владельца покупатель не отзывает: `isRestorable` приходит от
 * бэкенда `false`, и карточка объясняет, куда с этим идти, — теми же словами, что и бот
 * (`_ORDER_STATUS_NEWS` в `apps/api/app/telegram/messages.py`), потому что
 * уведомление и страница читаются подряд. Адрес приходит в `contactLink`.
 *
 * Комментарий правится отдельной кнопкой, а не по каждому нажатию клавиши:
 * иначе на каждую букву уходил бы PATCH.
 */

const NOTE_MAX_LENGTH = 2000

const DEFAULT_SKELETON_ROWS = 2

export const OrderDetails: FC<IOrderDetailsProps & IBasicStyling> = ({
  order,
  isLoading = false,
  skeletonRows = DEFAULT_SKELETON_ROWS,
  buildProductHref,
  isCurrentCycle = false,
  contactLink,
  onItemQuantityChange,
  onItemRemove,
  addItem,
  promoCode,
  promoCodesHref,
  onNoteSave,
  onCancel,
  onRestore,
  isBusy = false,
  busyItemId = null,
  error = null,
  className,
}) => {
  const savedNote = order?.note ?? ''

  const [isEditingNote, setIsEditingNote] = useState(false)
  const [note, setNote] = useState(savedNote)

  const startEditingNote = (): void => {
    setNote(savedNote)
    setIsEditingNote(true)
  }

  /*
    Редактор закрывается только после успешного сохранения: при сбое сети или
    после дедлайна набранный на телефоне текст пропадал вместе с редактором.
  */
  const submitNote = async (): Promise<void> => {
    const trimmed = note.trim()
    const isSaved = await onNoteSave?.(trimmed === '' ? null : trimmed)

    if (isSaved !== false) {
      setIsEditingNote(false)
    }
  }

  /*
    Скелетон повторяет раскладку карточки — шапка со статусом, позиции, итог.
    Хуки объявлены выше него намеренно: ранний возврат до `useState` менял бы
    их число между рендерами.
  */
  if (isLoading) {
    return (
      <div className={clsx(styles.container, className)} aria-busy={true}>
        {/*
          Ширины строк шапки — в пикселях, а не в процентах: `headMain`
          растягивается содержимым, а у скелетона содержимого нет, и от
          нулевой ширины родителя проценты дали бы нулевые же полоски.
        */}
        <div className={styles.head}>
          <div className={styles.headMain}>
            <Skeleton width={180} height={24} />
            <Skeleton width={220} height={14} />
          </div>

          <Skeleton shape="block" width={120} height={28} />
        </div>

        <Divider />

        <div className={styles.items}>
          {Array.from({ length: skeletonRows }, (_, index) => (
            // eslint-disable-next-line react/no-array-index-key
            <div key={index} className={styles.skeletonRow}>
              <Skeleton shape="block" width={64} className={styles.skeletonThumb} />

              <div className={styles.skeletonLines}>
                <Skeleton width="55%" />
                <Skeleton width="30%" height={14} />
              </div>
            </div>
          ))}
        </div>

        <Skeleton width="40%" height={24} />
      </div>
    )
  }

  // Заявки нет и загрузка кончилась: что показать вместо неё, решает страница.
  if (order === null) {
    return null
  }

  const isEditable = order.isEditable && onItemQuantityChange !== undefined
  const isRestorable = order.isRestorable && onRestore !== undefined
  const isCancellable = order.isCancellable && onCancel !== undefined

  const isPromoCodeShown = isEditable && promoCode !== undefined

  /* Акции со скидкой в деньгах; у кода строка - его же «Промокод XXXX» (`isPromoCode`). */
  const discountedPromotions = order.promotions.filter(entry => entry.discountCents > 0)
  const isCodeInDiscounts = discountedPromotions.some(entry => entry.isPromoCode)
  /* Отозванный код - не новость: его уже отобрали, показывать «вы получили» нечего. */
  const issuedCodes = order.issuedPromoCodes.filter(issued => issued.status !== 'REVOKED')

  /*
    Подпись под шапкой отвечает ровно на один вопрос: что с этой заявкой можно
    сделать сейчас. Поэтому ветки исключают друг друга, а не складываются —
    сказать отменённой заявке «изменить уже нельзя», когда её можно вернуть,
    значит закрыть человеку единственный оставшийся выход.
  */
  const notice = (): ReactNode => {
    if (isEditable) {
      return (
        <Text size="sm" tone="secondary">
          Состав можно поменять, пока сбор открыт и заявка не подтверждена. Цены пока не
          зафиксированы: они идут вслед за каталогом - окончательными они станут в момент
          подтверждения.
        </Text>
      )
    }

    if (isRestorable && order.cycleId === null) {
      return (
        <Text size="sm" tone="secondary">
          Заявка отменена - её можно вернуть тем же составом, оформлять заново не нужно: она снова
          встанет в очередь на подтверждение.
        </Text>
      )
    }

    if (isRestorable) {
      return (
        <Text size="sm" tone="secondary">
          Заявка отменена, но сбор ещё открыт - её можно вернуть тем же составом. Оформлять заново
          не нужно: она снова встанет в очередь на подтверждение, а цены до него идут вслед за
          каталогом.
        </Text>
      )
    }

    /*
      Заявка ждёт, а сбор уже закрыт. Раньше здесь не было ничего: карточка
      возвращала `null`, и человек смотрел на «Ожидает подтверждения» без
      единого слова о том, чего именно он ждёт и сколько это нормально длится.
      Ветки идут по стадии, потому что ждать три дня и ждать три месяца — это
      разные новости, а статус на бэкенде для обеих один.
    */
    if (order.status === 'PENDING' && order.pendingStage !== null) {
      const contact =
        contactLink === undefined ? (
          'Instagram магазина'
        ) : (
          <AppLink className={styles.contactLink} {...contactLink}>
            Instagram магазина
          </AppLink>
        )

      if (order.pendingStage === 'PURCHASING') {
        return (
          <Text size="sm" tone="secondary">
            Сбор закрыт - владелец закупает заявки. Состав уже не изменить, но пока заявку не
            подтвердили, её можно отменить.
          </Text>
        )
      }

      if (order.pendingStage === 'DELAYED') {
        return (
          <Text size="sm" tone="secondary">
            Сбор закрылся несколько дней назад, а заявка всё ещё ждёт подтверждения. Если ответа
            долго нет - напишите в {contact}.
          </Text>
        )
      }

      if (order.pendingStage === 'UNFULFILLED') {
        return (
          <Text size="sm" tone="secondary">
            Заявка не вошла в закупку: сбор закрылся давно, а подтверждения так и не было. Товары не
            куплены - их можно заказать в следующем сборе. Если это ошибка, напишите в {contact}.
          </Text>
        )
      }
    }

    /*
      Заявка вне сбора (сертификат, оформленный при закрытом сборе): стадий сбора у неё
      нет, и ждёт она только ответа магазина.
    */
    if (order.status === 'PENDING' && order.pendingStage === null) {
      return (
        <Text size="sm" tone="secondary">
          Ждёт подтверждения
        </Text>
      )
    }

    /*
      Счёт уже у покупателя в Telegram, а сайт об оплате ничего не знает: чек
      принимает только бот. Без этой подписи «Ожидает оплаты» читалась бы как
      просьба заплатить здесь, где платить нечем.
    */
    if (order.status === 'AWAITING_PAYMENT') {
      return (
        <Text size="sm" tone="secondary">
          Заявку приняли - сумму и реквизиты мы отправили в Telegram. После оплаты пришлите чек
          боту, и заявка станет подтверждённой.
        </Text>
      )
    }

    if (isCurrentCycle) {
      /*
        Отмена владельца — его решение, и снимает его он сам. Покупателю здесь
        нечего нажать, и молчание выглядело бы как пропавшая кнопка: раз возврата
        нет, надо сказать, почему и куда идти. Instagram — единственный обратный
        адрес магазина: бот односторонний, и без ссылки «напишите» никуда не ведёт.

        Только пока сбор текущий: в закрытом «напишите, если это ошибка» —
        совет исправить то, чего уже не исправить.
      */
      if (order.status === 'CANCELLED_BY_OWNER') {
        return (
          <Text size="sm" tone="secondary">
            Заявка отменена магазином. Если это ошибка - напишите в{' '}
            {contactLink === undefined ? (
              'Instagram магазина'
            ) : (
              <AppLink className={styles.contactLink} {...contactLink}>
                Instagram магазина
              </AppLink>
            )}
            .
          </Text>
        )
      }

      return (
        <Text size="sm" tone="secondary">
          Заявка относится к текущему сбору. Изменить её уже нельзя - напишите нам.
        </Text>
      )
    }

    return null
  }

  return (
    <div className={clsx(styles.container, className)}>
      <div className={styles.head}>
        <div className={styles.headMain}>
          {/* h2: h1 страницы занят названием раздела в `AccountTemplate`. */}
          <Heading level={2} size="md">
            {`Заявка ${orderNumber(order.id)}`}
          </Heading>
          <Text size="sm" tone="muted">
            {order.cycleId === null
              ? `Оформлена ${formatDateTime(order.createdAt)} · Вне сбора`
              : `Оформлена ${formatDateTime(order.createdAt)}`}
          </Text>
        </div>

        <OrderStatusBadge status={order.status} />
      </div>

      {notice()}

      {error !== null && (
        <Alert tone="danger" title="Не получилось">
          {error}
        </Alert>
      )}

      {isEditingNote ? (
        <div className={styles.note}>
          <Textarea
            value={note}
            onChange={setNote}
            label="Комментарий к заявке"
            hint="Пожелания по составу, срокам или способу связи"
            maxLength={NOTE_MAX_LENGTH}
            rows={3}
            disabled={isBusy}
          />

          <div className={styles.noteActions}>
            <Button
              size="sm"
              onClick={() => {
                void submitNote()
              }}
              isLoading={isBusy}
            >
              Сохранить комментарий
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={isBusy}
              onClick={() => {
                setIsEditingNote(false)
              }}
            >
              Отменить
            </Button>
          </div>
        </div>
      ) : (
        (savedNote !== '' || (isEditable && onNoteSave !== undefined)) && (
          <div className={styles.note}>
            <Text size="sm" weight="medium">
              Ваш комментарий
            </Text>
            <Text size="sm" tone={savedNote === '' ? 'muted' : 'secondary'}>
              {savedNote === '' ? 'Пока пусто' : savedNote}
            </Text>

            {isEditable && onNoteSave !== undefined && (
              <div className={styles.noteActions}>
                <Button size="sm" variant="ghost" disabled={isBusy} onClick={startEditingNote}>
                  {savedNote === '' ? 'Добавить комментарий' : 'Изменить комментарий'}
                </Button>
              </div>
            )}
          </div>
        )
      )}

      <Divider />

      <div className={styles.items}>
        {order.items.map(item => {
          const isRowBusy = isBusy && (busyItemId === null || busyItemId === item.id)

          return (
            <ItemRow
              key={item.id}
              item={item}
              discount={
                item.discountKind === null || item.discountValue === null
                  ? null
                  : {
                      cents: item.discountCents,
                      label: formatDiscount(item.discountKind, item.discountValue),
                      note: item.discountNote,
                    }
              }
              href={item.productId === null ? null : buildProductHref(item.productSlug)}
              onQuantityChange={
                isEditable
                  ? quantity => {
                      onItemQuantityChange?.(item.id, quantity)
                    }
                  : undefined
              }
              onRemove={
                isEditable && onItemRemove !== undefined
                  ? () => {
                      onItemRemove(item.id)
                    }
                  : undefined
              }
              // Последнюю позицию бэкенд убрать не даст — для этого есть отмена заявки.
              canRemove={order.items.length > 1}
              removeLabel={`Убрать из заявки: ${lineName(item)}`}
              isBusy={isRowBusy}
              /*
                В заявке гаснет и количество: правка уходит на сервер как есть
                (в отличие от корзины, где она оптимистичная), и второе нажатие
                до ответа спорило бы с первым.
              */
              isQuantityBusy={isRowBusy}
            />
          )
        })}
      </div>

      {/*
        Подарки акций - строками после состава: их не правят и не убирают, но они
        входят в заявку, и владелец положит их вместе с товарами.
      */}
      {order.gifts.length > 0 && (
        <div className={styles.gifts}>
          {order.gifts.map(gift => (
            <GiftLine
              key={gift.id}
              gift={gift}
              note={order.promotions.find(entry => entry.id === gift.orderPromotionId)?.title}
            />
          ))}
        </div>
      )}

      {/*
        Добавление стоит между составом и итогом: это продолжение состава, и
        оно должно попасть в поле зрения раньше, чем сумма, которую поменяет.
      */}
      {isEditable && addItem}

      {/* Промокод - следом за составом: от состава зависят его условия, от него - сумма. */}
      {isPromoCodeShown && promoCode}

      {/*
        Скидка на всю заявку — своей строкой над итогом, с причиной: сумма ниже
        каталожной без слова о том, откуда она, читалась бы как ошибка.
      */}
      {order.discountKind !== null && order.discountValue !== null && order.discountCents > 0 && (
        <div className={styles.discountRow}>
          <Text size="sm">
            {`Скидка на заявку ${formatDiscount(order.discountKind, order.discountValue)}`}
          </Text>
          <Text size="sm">{`-${formatPrice(order.discountCents)}`}</Text>
          {order.discountNote !== null && (
            <Text className={styles.discountNote} size="sm" tone="muted">
              {order.discountNote}
            </Text>
          )}
        </div>
      )}

      {/*
        Скидки акций и промокода - по строке на каждую, суммы с сервера. Акция,
        давшая только подарок, строки не получает: он уже виден выше. Заявка со
        счётом хранит замороженную сумму, поэтому строки тоже снимок.
      */}
      {discountedPromotions.length > 0 && (
        <div className={styles.promotions}>
          {discountedPromotions.map(entry => (
            <div key={entry.id} className={styles.discountRow}>
              <Text size="sm">{entry.isPromoCode ? entry.title : `Акция «${entry.title}»`}</Text>
              <Text size="sm" tone="success">{`-${formatPrice(entry.discountCents)}`}</Text>
            </div>
          ))}
        </div>
      )}

      {/* Код без скидки в деньгах. У правимой заявки его показывает сам слот промокода. */}
      {order.promoCode !== null && !isCodeInDiscounts && !isPromoCodeShown && (
        <Text size="sm" tone="muted">
          {`Промокод ${order.promoCode.code} - ${PROMO_CODE_STATUS_LABELS[order.promoCode.status]}`}
        </Text>
      )}

      <div className={styles.totalRow}>
        <Text weight="medium">{`Итого · ${pluralize(order.items.length, ITEM_FORMS)}`}</Text>
        <div className={styles.totals}>
          {order.totalCents !== order.subtotalCents && (
            <span className={styles.totalBefore}>{formatPrice(order.subtotalCents)}</span>
          )}
          <Price priceCents={order.totalCents} size="lg" />
        </div>
      </div>

      {/* Сертификат - оплата, а не скидка: итог выше прежний, перевести нужно остаток. */}
      {order.certificate !== null && (
        <>
          <div className={styles.discountRow}>
            <Text size="sm">{`Оплачено сертификатом ${order.certificate.code}`}</Text>
            <Text size="sm" tone="success">{`-${formatPrice(order.certificate.amountCents)}`}</Text>
          </div>

          <div className={styles.totalRow}>
            <Text weight="medium">К переводу</Text>
            <div className={styles.totals}>
              <Price
                priceCents={Math.max(0, order.totalCents - order.certificate.amountCents)}
                size="lg"
              />
            </div>
          </div>
        </>
      )}

      {issuedCodes.map(issued => (
        <Alert
          key={issued.id}
          tone="success"
          title={`За эту заявку вы получили промокод ${issued.code}`}
        >
          {[
            describePromoCodeRewards(issued),
            describePromoCodeConditions(issued),
            issued.expiresAt === null
              ? `действует с ${formatDateTime(issued.validFrom)}`
              : `действует до ${formatDateTime(issued.expiresAt)}`,
          ]
            .filter(part => part !== '')
            .join(', ')}
          {promoCodesHref !== undefined && (
            <>
              {'. '}
              <AppLink href={promoCodesHref} className={styles.codesLink}>
                Мои промокоды
              </AppLink>
            </>
          )}
        </Alert>
      ))}

      {isCancellable && (
        <div className={styles.footer}>
          <Text size="sm" tone="muted">
            Отменённую заявку мы увидим и поймём, что вы передумали. Передумать обратно можно, пока
            заявку ещё ждёт закупка.
          </Text>
          <Button variant="danger" disabled={isBusy} onClick={onCancel}>
            Отменить заявку
          </Button>
        </div>
      )}

      {/*
        Возврат стоит на месте отмены и такой же кнопкой — это одно решение,
        просто повёрнутое обратно. Кнопка обычная, не `danger`: возвращать
        заявку не страшно, страшно было отменять.
      */}
      {isRestorable && (
        <div className={styles.footer}>
          <Text size="sm" tone="muted">
            Ничего не потеряно: состав и цены сохранены такими, какими были при оформлении
          </Text>
          <Button disabled={isBusy} onClick={onRestore}>
            Вернуть заявку
          </Button>
        </div>
      )}
    </div>
  )
}
