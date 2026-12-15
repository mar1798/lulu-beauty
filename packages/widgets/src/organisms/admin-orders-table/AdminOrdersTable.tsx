import clsx from 'clsx'
import { Fragment, type FC, useState } from 'react'
import type { IAdminOrdersTableProps, IBasicStyling } from '../../types'
import { IconPencil, IconPercent, IconTelegram, IconTrash } from '../../svg/icons'
import { AppLink } from '../../atoms/app-link'
import { Badge } from '../../atoms/badge'
import { IconButton } from '../../atoms/icon-button'
import { Price, formatPrice } from '../../atoms/price'
import { Skeleton } from '../../atoms/skeleton'
import { orderNumber } from '../../molecules/order-card'
import { isAdminEditable, isDiscountable } from '../../molecules/order-status-badge'
import { StatusSelect } from '../../molecules/status-select'
import { formatDate, formatDateTime } from '../../utils/datetime'
import {
  formatDiscount,
  hasAnyDiscount,
  hasDiscountableItems,
  isCertificatesOnly,
} from '../../utils/discount'
import { PROMO_CODE_STATUS_LABELS } from '../../utils/promotion'
import { formatVariant } from '../../utils/variants'
import { type IPluralForms, pluralize } from '../../utils/plural'
import * as styles from './AdminOrdersTable.css'

/** Состав считается в штуках: «Крем ×2» — это два товара, а не один. */
const UNIT_FORMS: IPluralForms = ['товар', 'товара', 'товаров']

/**
 * Заявки покупателей с возможностью сменить статус.
 *
 * Состав заявки раскрывается по строке, а не открывается отдельной страницей:
 * владельцу нужно собрать заказ, то есть видеть позиции нескольких заявок
 * подряд, и переходы туда-обратно этому мешают.
 *
 * Под суммой — метка оплаты у заявок «Ожидает оплаты»: «Чек на проверке», если
 * покупатель прислал чек в бот (там же владелец жмёт «Оплата получена»), иначе
 * «Не оплачено». Сама оплата — уже статус («Подтверждена»), отдельной метки ей не нужно.
 *
 * Телефон — ссылка `tel:`: заявку владелец подтверждает в чате бота, но о выдаче
 * договаривается лично, и копировать номер для этого руками незачем. Адрес
 * доставки и комментарий к получению из профиля покупателя — в раскрытом
 * составе, под комментарием к заявке: в строке им не хватило бы места.
 *
 * Ниже `md` та же разметка раскладывается в карточки (см. миксин
 * `styling/mixin/table.ts`): название колонки берётся из `data-label`, а роли
 * проставлены явно — `display: block` снимает встроенные роли таблицы. Статус и
 * кнопки действий (изменить состав, написать через бота, удалить) делят на карточке одну строку:
 * остальные ячейки занимают всю ширину, эти две — нет, и подписи у статуса там
 * тоже нет.
 *
 * «Написать через бота» — для покупателя, которого по номеру в Telegram не
 * найти: поиск по номеру закрывается настройками приватности, а чат с ботом от
 * номера не зависит. Без привязки к боту кнопка недоступна и говорит почему.
 *
 * «Изменить состав» доступна до оплаты включительно (`isAdminEditable`). У
 * остальных заявок кнопка на месте, но недоступна и говорит почему: иначе
 * кнопки в строках сдвигались бы от статуса к статусу.
 *
 * Заявка, которую оформил админ за покупателя, помечена под датой — с именем
 * того админа: их бывает несколько, и иначе не понять, откуда она взялась.
 *
 * «Скидка» (знак процента) — до оплаты (`isDiscountable`), не для заявки с подарочным
 * сертификатом и не для заявки из одних сертификатов (если на ней есть скидка -
 * её ещё можно снять); у остальных заявок
 * кнопка на месте, но недоступна и говорит почему. Заявка со скидкой помечена
 * под суммой, а в раскрытом составе у строки со скидкой — зачёркнутая цена,
 * размер и причина, у скидки на всю заявку — своя строка под составом.
 */

const DEFAULT_SKELETON_ROWS = 5

/** Заявка, покупатель, состав, сумма, статус — колонка действий необязательна. */
const BASE_COLUMNS = 5

/** Сколько колонок перед «Составом» — их в строке итогов занимает подпись «Итого». */
const LEADING_COLUMNS = 2

/**
 * Номер заявки в админке — тот же короткий номер, что у покупателя, только
 * заглавными. Страница берёт его отсюда же для окна «Написать через бота».
 */
export const adminOrderNumber = (id: string): string => orderNumber(id).toUpperCase()

export const AdminOrdersTable: FC<IAdminOrdersTableProps & IBasicStyling> = ({
  orders,
  onStatusChange,
  onDelete,
  onMessage,
  onEdit,
  onDiscount,
  buildProductHref,
  isLoading = false,
  skeletonRows = DEFAULT_SKELETON_ROWS,
  busyId = null,
  emptyState,
  summary,
  className,
}) => {
  const [expanded, setExpanded] = useState<string[]>([])

  const toggle = (orderId: string): void => {
    setExpanded(current =>
      current.includes(orderId) ? current.filter(id => id !== orderId) : [...current, orderId]
    )
  }

  if (!isLoading && orders.length === 0) {
    return <>{emptyState}</>
  }

  /*
    Колонка действий необязательна, а `colSpan` у скелетонов и состава — нет.
    Она есть, если есть хоть одно действие.
  */
  const hasActions =
    onDelete !== undefined ||
    onMessage !== undefined ||
    onEdit !== undefined ||
    onDiscount !== undefined
  const columnCount = hasActions ? BASE_COLUMNS + 1 : BASE_COLUMNS

  return (
    <div className={clsx(styles.wrap, className)}>
      <table className={styles.table} role="table">
        <thead className={styles.head} role="rowgroup">
          <tr className={styles.row} role="row">
            <th className={styles.headCell} scope="col" role="columnheader">
              Заявка
            </th>
            <th className={styles.headCell} scope="col" role="columnheader">
              Покупатель
            </th>
            <th className={styles.headCell} scope="col" role="columnheader">
              Состав
            </th>
            <th className={styles.headCell} scope="col" role="columnheader">
              Сумма
            </th>
            <th className={styles.headCell} scope="col" role="columnheader">
              Статус
            </th>
            {hasActions && (
              <th className={styles.headActionsCell} scope="col" role="columnheader">
                Действия
              </th>
            )}
          </tr>
        </thead>

        <tbody className={styles.body} role="rowgroup" aria-busy={isLoading}>
          {isLoading
            ? Array.from({ length: skeletonRows }, (_, index) => (
                // eslint-disable-next-line react/no-array-index-key
                <tr key={index} className={styles.row} role="row">
                  <td className={styles.cell} role="cell" colSpan={columnCount}>
                    <Skeleton height={40} shape="block" />
                  </td>
                </tr>
              ))
            : orders.map(order => {
                const isExpanded = expanded.includes(order.id)

                return (
                  /* Fragment с ключом: строка заявки и строка состава — соседи в `tbody`. */
                  <Fragment key={order.id}>
                    <tr className={styles.row} role="row">
                      <td className={styles.cell} role="cell">
                        <div className={styles.order}>
                          <span className={styles.number}>№ {adminOrderNumber(order.id)}</span>
                          <span className={styles.date}>{formatDateTime(order.createdAt)}</span>
                          {order.cycleId === null && (
                            <span className={styles.promoBadge}>
                              <Badge tone="info">Вне сбора</Badge>
                            </span>
                          )}
                          {(order.promotions.length > 0 || order.gifts.length > 0) && (
                            <span className={styles.promoBadge}>
                              <Badge tone="brand">Акция</Badge>
                            </span>
                          )}
                          {order.createdById !== null && (
                            <span className={styles.origin}>
                              {order.createdByName === null
                                ? 'Из админки'
                                : `Из админки - ${order.createdByName}`}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className={styles.cell} role="cell">
                        <div className={styles.customer}>
                          <span className={styles.customerName}>{order.customerName}</span>
                          <AppLink
                            href={`tel:${order.customerPhone}`}
                            className={styles.phone}
                            legacy={true}
                          >
                            {order.customerPhone}
                          </AppLink>
                        </div>
                      </td>

                      <td className={styles.cell} role="cell" data-label="Состав">
                        <button
                          type="button"
                          className={styles.toggle}
                          aria-expanded={isExpanded}
                          onClick={() => {
                            toggle(order.id)
                          }}
                        >
                          {pluralize(
                            order.items.reduce((sum, item) => sum + item.quantity, 0),
                            UNIT_FORMS
                          )}
                        </button>
                      </td>

                      <td className={styles.cell} role="cell" data-label="Сумма">
                        <div className={styles.total}>
                          <Price priceCents={order.totalCents} size="sm" />
                          {order.totalCents !== order.subtotalCents && (
                            <Badge tone="accent">Со скидкой</Badge>
                          )}
                          {order.hasReceipt ? (
                            <Badge tone="warning" withDot={true}>
                              Чек на проверке
                            </Badge>
                          ) : (
                            order.status === 'AWAITING_PAYMENT' && (
                              <Badge tone="warning" withDot={true}>
                                Не оплачено
                              </Badge>
                            )
                          )}
                        </div>
                      </td>

                      <td className={styles.statusCell} role="cell">
                        <StatusSelect
                          value={order.status}
                          isLabelHidden={true}
                          isEmpty={order.items.length === 0}
                          isCertificatesOnly={isCertificatesOnly(order)}
                          disabled={busyId === order.id}
                          onChange={status => {
                            onStatusChange(order, status)
                          }}
                        />
                      </td>

                      {hasActions && (
                        <td className={styles.actionsCell} role="cell">
                          <div className={styles.actions}>
                            {onEdit !== undefined && (
                              <IconButton
                                icon={<IconPencil />}
                                label={`Изменить состав заявки № ${adminOrderNumber(order.id)}`}
                                size="sm"
                                hasPopup="dialog"
                                disabled={busyId === order.id}
                                unavailableReason={
                                  isAdminEditable(order.status)
                                    ? null
                                    : 'Состав меняется только до оплаты включительно'
                                }
                                onClick={() => {
                                  onEdit(order)
                                }}
                              />
                            )}
                            {onDiscount !== undefined && (
                              <IconButton
                                icon={<IconPercent />}
                                label={`Скидка по заявке № ${adminOrderNumber(order.id)}`}
                                size="sm"
                                hasPopup="dialog"
                                disabled={busyId === order.id}
                                unavailableReason={
                                  !isDiscountable(order.status)
                                    ? 'Скидку можно дать только до оплаты'
                                    : order.certificate !== null
                                      ? 'В заявке подарочный сертификат - скидки не действуют'
                                      : !hasDiscountableItems(order) && !hasAnyDiscount(order)
                                        ? 'В заявке только подарочные сертификаты - скидку на неё не дают'
                                        : null
                                }
                                onClick={() => {
                                  onDiscount(order)
                                }}
                              />
                            )}
                            {onMessage !== undefined && (
                              <IconButton
                                icon={<IconTelegram />}
                                label={`Написать покупателю заявки № ${adminOrderNumber(order.id)} через бота`}
                                size="sm"
                                hasPopup="dialog"
                                disabled={busyId === order.id}
                                unavailableReason={
                                  order.canMessage ? null : 'Покупатель не привязан к боту'
                                }
                                onClick={() => {
                                  onMessage(order)
                                }}
                              />
                            )}
                            {onDelete !== undefined && (
                              <IconButton
                                icon={<IconTrash />}
                                label={`Удалить заявку № ${adminOrderNumber(order.id)}`}
                                variant="danger"
                                size="sm"
                                disabled={busyId === order.id}
                                onClick={() => {
                                  onDelete(order)
                                }}
                              />
                            )}
                          </div>
                        </td>
                      )}
                    </tr>

                    {isExpanded && (
                      <tr className={clsx(styles.row, styles.detailsRow)} role="row">
                        <td className={styles.detailsCell} role="cell" colSpan={columnCount}>
                          <ul className={styles.items}>
                            {order.items.map(item => {
                              /*
                                Вариант отдельной подписью, а не в названии: две
                                строки одного товара — это два объёма или два
                                тона, и без него владелец видит в закупке дубль.
                              */
                              const volume = formatVariant(
                                item.productVolumeMl,
                                item.productShade,
                                item.productFaceValueCents
                              )

                              return (
                                <li key={item.id} className={styles.item}>
                                  <span className={styles.itemName}>
                                    {item.productId === null ? (
                                      item.productName
                                    ) : (
                                      <AppLink
                                        href={buildProductHref(item.productSlug)}
                                        className={styles.itemLink}
                                      >
                                        {item.productName}
                                      </AppLink>
                                    )}
                                    {volume !== null && (
                                      <span className={styles.itemVolume}>{volume}</span>
                                    )}
                                  </span>

                                  <span className={styles.itemQuantity}>× {item.quantity}</span>
                                  {item.discountCents > 0 && (
                                    <span className={styles.itemPriceBefore}>
                                      {formatPrice(item.lineTotalCents)}
                                    </span>
                                  )}
                                  <Price
                                    priceCents={item.lineTotalCents - item.discountCents}
                                    size="sm"
                                  />
                                  {item.discountKind !== null && item.discountValue !== null && (
                                    <span className={styles.discount}>
                                      {`Скидка ${formatDiscount(item.discountKind, item.discountValue)}`}
                                      {item.discountNote === null ? '' : ` - ${item.discountNote}`}
                                    </span>
                                  )}
                                </li>
                              )
                            })}
                          </ul>

                          {order.discountKind !== null && order.discountValue !== null && (
                            <p className={styles.discount}>
                              {`Скидка на заявку ${formatDiscount(order.discountKind, order.discountValue)}: -${formatPrice(order.discountCents)}`}
                              {order.discountNote === null ? '' : ` - ${order.discountNote}`}
                            </p>
                          )}

                          {order.promotions.length > 0 && (
                            <div className={styles.promoBlock}>
                              <span className={styles.promoTitle}>Акции</span>
                              <ul className={styles.promoList}>
                                {order.promotions.map(promotion => (
                                  <li key={promotion.id} className={styles.promoItem}>
                                    {promotion.title}
                                    {promotion.discountCents > 0 &&
                                      `: -${formatPrice(promotion.discountCents)}`}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {/*
                            Подарки — то, что нужно положить в посылку: названия и
                            количество. Свободный подарок (Mystery box) отличается от
                            товара пометкой: его нет в закупке, он лежит отдельным
                            блоком чек-листа.
                          */}
                          {order.gifts.length > 0 && (
                            <div className={styles.promoBlock}>
                              <span className={styles.promoTitle}>Подарки к заявке</span>
                              <ul className={styles.promoList}>
                                {order.gifts.map(gift => (
                                  <li key={gift.id} className={styles.promoItem}>
                                    {gift.title}
                                    {gift.quantity > 1 && ` × ${gift.quantity}`}
                                    {gift.kind === 'CUSTOM' && ' (свободный подарок)'}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {order.promoCode !== null && (
                            <p className={styles.discount}>
                              {`Промокод ${order.promoCode.code} (${PROMO_CODE_STATUS_LABELS[order.promoCode.status]})`}
                            </p>
                          )}

                          {/* Сертификат - оплата, а не скидка: итог прежний, переводить - остаток. */}
                          {order.certificate !== null && (
                            <p className={styles.discount}>
                              {`Оплачено сертификатом ${order.certificate.code}: ${formatPrice(order.certificate.amountCents)}. К переводу: ${formatPrice(Math.max(0, order.totalCents - order.certificate.amountCents))}`}
                            </p>
                          )}

                          {order.issuedPromoCodes.length > 0 && (
                            <div className={styles.promoBlock}>
                              <span className={styles.promoTitle}>Выданные промокоды</span>
                              <ul className={styles.promoList}>
                                {order.issuedPromoCodes.map(code => (
                                  <li key={code.id} className={styles.promoItem}>
                                    {`${code.code} - ${PROMO_CODE_STATUS_LABELS[code.status]}${code.expiresAt === null ? ', бессрочный' : `, до ${formatDate(code.expiresAt)}`}`}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {order.note !== null && order.note !== '' && (
                            <p className={styles.note}>Комментарий: {order.note}</p>
                          )}

                          {/*
                            Из профиля покупателя, а не из заявки: адрес у человека
                            один на все заявки, и о выдаче договариваются по нему.
                          */}
                          {order.customerDeliveryAddress !== null && (
                            <p className={styles.delivery}>
                              Адрес доставки: {order.customerDeliveryAddress}
                            </p>
                          )}
                          {order.customerDeliveryNote !== null && (
                            <p className={styles.delivery}>
                              Получение: {order.customerDeliveryNote}
                            </p>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
        </tbody>

        {summary !== undefined && !isLoading && (
          <tfoot className={styles.foot} role="rowgroup">
            <tr className={styles.footRow} role="row">
              <td className={styles.footCell} role="cell" colSpan={LEADING_COLUMNS}>
                Итого: {pluralize(summary.orderCount, ['заявка', 'заявки', 'заявок'])}
              </td>
              <td className={styles.footCell} role="cell" data-label="Состав">
                {pluralize(summary.itemCount, UNIT_FORMS)}
              </td>
              <td className={styles.footCell} role="cell" data-label="Сумма">
                <Price priceCents={summary.totalCents} size="sm" />
              </td>
              <td
                className={styles.footFillerCell}
                role="cell"
                colSpan={columnCount - LEADING_COLUMNS - 2}
              />
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  )
}
