import { type FC } from 'react'
import type {
  IBadgeProps,
  IBasicStyling,
  IOrderStatusBadgeProps,
  OrderStatus,
  PendingStage,
} from '../../types'
import { Badge } from '../../atoms/badge'

/**
 * Статус заявки словами.
 *
 * Единственное место, где `OrderStatus` превращается в русский текст, — иначе
 * подписи разъезжаются между списком заявок, карточкой и админкой.
 *
 * Отмен две, и различаются они не оттенком, а тем, кто её сделал: покупатель
 * передумал или владелец не смог достать товар — для обеих сторон это разные
 * новости, и одна «Отменена» их путала. Что владелец вправе поставить и из какого
 * статуса, говорит `ORDER_STATUS_TRANSITIONS`; «Отменена покупателем» не встречается
 * там ни разу — это утверждение о чужом действии, и бэкенд его тоже не принимает
 * (`order_status_not_assignable`).
 */

interface IStatusView {
  label: string
  tone: IBadgeProps['tone']
}

const VIEWS: Record<OrderStatus, IStatusView> = {
  PENDING: { label: 'Ожидает подтверждения', tone: 'warning' },
  AWAITING_PAYMENT: { label: 'Ожидает оплаты', tone: 'accent' },
  CONFIRMED: { label: 'Подтверждена', tone: 'info' },
  READY: { label: 'Готова к выдаче', tone: 'brand' },
  COMPLETED: { label: 'Выдана', tone: 'success' },
  CANCELLED_BY_CUSTOMER: { label: 'Отменена покупателем', tone: 'danger' },
  CANCELLED_BY_OWNER: { label: 'Отменена магазином', tone: 'danger' },
}

/**
 * Короткая приписка к «Ожидает подтверждения» — та самая, которой не хватало.
 *
 * Сам бейдж не трогаем: статус на бэкенде один, и раскрашивать его в четыре
 * оттенка значило бы обещать четыре разных состояния там, где отличается только
 * положение сбора во времени. Приписка отвечает ровно на вопрос «почему она
 * висит»; что при этом можно нажать, говорят флаги заявки, а не она.
 *
 * Здесь же, а не в карточках: это единственное место, где состояние заявки
 * превращается в русский текст, и разъехавшиеся формулировки в списке и на
 * странице читались бы как два разных положения дел.
 */
const PENDING_STAGE_HINTS: Record<PendingStage, string> = {
  COLLECTING: 'Сбор открыт - состав ещё можно менять',
  PURCHASING: 'Сбор закрыт, владелец закупает',
  DELAYED: 'Закупка идёт дольше обычного',
  UNFULFILLED: 'Заявка не вошла в закупку',
}

export const pendingStageHint = (stage: PendingStage): string => PENDING_STAGE_HINTS[stage]

/** Все статусы в порядке жизненного цикла — для фильтров и сводок. */
export const ORDER_STATUSES: OrderStatus[] = [
  'PENDING',
  'AWAITING_PAYMENT',
  'CONFIRMED',
  'READY',
  'COMPLETED',
  'CANCELLED_BY_CUSTOMER',
  'CANCELLED_BY_OWNER',
]

/**
 * Куда заявка может уйти из каждого статуса — зеркало `ALLOWED_TRANSITIONS`
 * в `apps/api/app/orders/models.py`.
 *
 * Правило теперь есть на бэкенде (он отвечает `order_status_transition_invalid`),
 * поэтому список выбора обязан его повторять: раньше в поле стояли все статусы
 * подряд, и промах мышью на строку «Подтверждена» у отменённой заявки отправлял
 * покупателю уведомление о заявке, которую тот отозвал.
 *
 * «Ожидает оплаты» → «Подтверждена» — это и есть оплата: обычно её ставит
 * принятый в боте чек, а здесь владелец отмечает деньги, пришедшие мимо бота.
 * Без оплаты к выдаче не перейти.
 *
 * Отмена доступна из любого живого статуса — «не смогла достать» случается
 * вплоть до выдачи. Отменённое возвращает тот, кто отменил, и только он:
 * свою отмену владелец снимает здесь («Отменена магазином» → «Ожидает»), а
 * «Отменена покупателем» ему недоступна — из неё покупатель выходит сам,
 * кнопкой «Вернуть заявку» на своей странице. «Выдана» не ведёт никуда; единственное
 * исключение - заявка из одних сертификатов, её владелец может отменить и из «Выдана»
 * (это знает `StatusSelect`, в таблице исключения нет).
 *
 * Второе исключение: переход «Ожидает подтверждения» → «Подтверждена» на бэкенде есть, но
 * только для заявки, которую целиком оплатил подарочный сертификат. Его вызывает «Принять»
 * (`AWAITING_PAYMENT`): API сам перенаправляет такую заявку в «Подтверждена». Поэтому в
 * таблице этого перехода нет намеренно.
 */
export const ORDER_STATUS_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ['AWAITING_PAYMENT', 'CANCELLED_BY_OWNER'],
  AWAITING_PAYMENT: ['CONFIRMED', 'CANCELLED_BY_OWNER'],
  CONFIRMED: ['READY', 'CANCELLED_BY_OWNER'],
  READY: ['COMPLETED', 'CANCELLED_BY_OWNER'],
  COMPLETED: [],
  CANCELLED_BY_CUSTOMER: [],
  CANCELLED_BY_OWNER: ['PENDING'],
}

/**
 * Где админ ещё может менять состав заявки — зеркало `ADMIN_EDITABLE_STATUSES`
 * в `apps/api/app/orders/models.py`. Вплоть до оплаты включительно: закупают
 * под эти заявки, и то, чего не удалось достать, или то, что покупатель
 * попросил добавить, правится здесь. С «Готова к выдаче» товар на полке или
 * уже выдан, а отменённая заявка — запись о том, что её нет.
 */
export const ADMIN_EDITABLE_STATUSES: readonly OrderStatus[] = [
  'PENDING',
  'AWAITING_PAYMENT',
  'CONFIRMED',
]

export const isAdminEditable = (status: OrderStatus): boolean =>
  ADMIN_EDITABLE_STATUSES.includes(status)

/**
 * Где админ может дать или снять скидку — зеркало `DISCOUNTABLE_STATUSES` в
 * `apps/api/app/orders/models.py`. Только до оплаты: скидка меняет лишь
 * деньги, а у оплаченной заявки они уже пришли.
 */
export const DISCOUNTABLE_STATUSES: readonly OrderStatus[] = ['PENDING', 'AWAITING_PAYMENT']

export const isDiscountable = (status: OrderStatus): boolean =>
  DISCOUNTABLE_STATUSES.includes(status)

export const orderStatusLabel = (status: OrderStatus): string => VIEWS[status].label

export const OrderStatusBadge: FC<IOrderStatusBadgeProps & IBasicStyling> = ({
  status,
  className,
}) => (
  <Badge tone={VIEWS[status].tone} withDot={true} className={className}>
    {VIEWS[status].label}
  </Badge>
)
