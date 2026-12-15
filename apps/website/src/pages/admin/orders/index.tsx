import React, { useCallback, useEffect, useMemo, useState } from 'react'
import useSWR, { mutate as globalMutate } from 'swr'
import type { IAdminOrder, IOrderCycle, ISelectOption, OrderStatus } from 'widgets/types'
import { Alert, Button, Select, Switch } from 'widgets/atoms'
import { EmptyState, ORDER_STATUSES, Pagination, orderStatusLabel } from 'widgets/molecules'
import {
  AdminMessageDialog,
  AdminOrderDialog,
  AdminOrderDiscountDialog,
  AdminOrderEditDialog,
  AdminOrdersTable,
  adminOrderNumber,
} from 'widgets/organisms'
import { useConfirm, useToast } from 'widgets/contexts'
import { formatDate } from 'widgets/utils'
import { IconDownload, IconPlus } from 'widgets/svg'
import { AdminShell } from '@/layouts/AdminShell'
import { useActiveCycle } from '@/hooks/useActiveCycle'
import { useAdminOrderDraft } from '@/hooks/useAdminOrderDraft'
import { useAdminOrderDiscount } from '@/hooks/useAdminOrderDiscount'
import { useAdminOrderEdit } from '@/hooks/useAdminOrderEdit'
import { saveBlob } from '@/services/api'
import { isApiError, messageForError } from '@/services/apiErrors'
import {
  OWNER_MESSAGE_MAX_LENGTH,
  deleteOrder,
  listAdminOrders,
  listCycles,
  messageCustomer,
  updateOrderStatus,
} from '@/services/endpoints/admin'
import { createExportLink, downloadOrdersExport } from '@/services/endpoints/export'
import { needsLinkDownload, openDownloadLink } from '@/utils/exportDownload'
import { adminOrdersKey, cyclesKey, isAdminOverviewKey } from '@/services/swrKeys'
import { scrollToTop } from '@/utils/scroll'
import * as styles from '@/styles/admin.css'
import { useClampedPage } from '@/hooks/useClampedPage'

/**
 * Заявки покупателей: фильтр по сбору и статусу, смена статуса, выгрузка.
 *
 * Выгрузка — сводный лист закупки: одна строка на товар, количество
 * просуммировано по всем заявкам, попавшим под текущие фильтры (сбор и
 * статус), плюс итоговая строка. Фильтры уходят в выгрузку теми же, что
 * стоят над таблицей.
 *
 * Тумблер «Цены в файле» убирает из листа колонки цены и суммы: тот же файл
 * часто пересылают поставщику, и наши цены там лишние. Без цен строки одного
 * товара, купленного по разной цене, бэк сливает в одну — иначе в листе стояли
 * бы две неотличимые.
 *
 * «Написать через бота» — окно с текстом для покупателя, которого по номеру в
 * Telegram не найти. Ошибка отправки остаётся в окне вместе с набранным
 * текстом; «не привязан» и «заблокировал бота» вдобавок перечитывают список —
 * привязки нет (или бэк её только что снял), и кнопка у заявки должна погаснуть.
 *
 * «Создать заявку» — окно, где админ оформляет заявку за покупателя: опоздал к
 * дедлайну или попросил в личке. Всё состояние окна — в `useAdminOrderDraft`.
 *
 * Карандаш в строке — окно правки состава: до оплаты включительно, статус от
 * неё не меняется, покупатель получает новый состав в боте. Всё состояние
 * окна — в `useAdminOrderEdit`.
 *
 * Знак процента в строке — окно скидки: на позицию или на всю заявку, до
 * оплаты. Перед отправкой — подтверждение с новой суммой; покупатель получает
 * скидку и её причину в боте. Всё состояние — в `useAdminOrderDiscount`.
 *
 * Качается через `fetch`, а не обычной ссылкой: ручка админская,
 * и отказ (403, 500) на ссылке превратился бы в скачанный файл с текстом
 * ошибки внутри. Имя файла берётся из `Content-Disposition` — там RFC 5987,
 * то есть кириллица в имени переживает прокси.
 */

const PAGE_SIZE = 20
const ALL = ''

const STATUS_OPTIONS: ISelectOption[] = [
  { value: ALL, label: 'Любой статус' },
  // Обе отмены — отдельными пунктами: владельцу нужно уметь отобрать именно те,
  // от которых отказался покупатель.
  ...ORDER_STATUSES.map(status => ({ value: status, label: orderStatusLabel(status) })),
]

/** Значение пункта «Без сбора» в выборе сбора: заявки вне сбора (`withoutCycle=true`). */
const WITHOUT_CYCLE = 'without-cycle'

const cycleLabel = (cycle: IOrderCycle): string =>
  `${cycle.label ?? 'Без подписи'} - ${formatDate(cycle.deadlineAt)}`

/**
 * Какой сбор стоит в фильтре при первом открытии страницы: открытый сейчас, а
 * если открытого нет — последний закрытый. «Все сборы» остаются доступны, но
 * только явным выбором: по умолчанию владельцу нужен текущий сбор, а не вся
 * история заявок вперемешку.
 *
 * `list` на бэкенде отдаёт сборы по возрастанию дедлайна, поэтому последний
 * закрытый — последний в отфильтрованном списке.
 */
const defaultCycleId = (cycles: IOrderCycle[], active: IOrderCycle | null): string => {
  if (active !== null) {
    return active.id
  }

  return cycles.filter(cycle => cycle.status === 'CLOSED').at(-1)?.id ?? ALL
}

const AdminOrdersPage: React.FC = () => {
  const { notify } = useToast()
  const { confirm } = useConfirm()
  const draft = useAdminOrderDraft()
  const edit = useAdminOrderEdit()
  const discount = useAdminOrderDiscount()

  /*
    Выбор владельца, а не действующий фильтр: пока он ничего не выбрал (`null`),
    фильтр берётся по умолчанию — текущим сбором (см. `cycleId` ниже). Явно
    выбранные «Все сборы» — это `ALL`, и умолчание его уже не перебьёт.
  */
  const [chosenCycleId, setChosenCycleId] = useState<string | null>(null)
  const [status, setStatus] = useState(ALL)
  const [page, setPage] = useState(1)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [isExporting, setIsExporting] = useState(false)
  /*
    Цены в выгрузке. По умолчанию включены — это закупка самого владельца.
    Выключаются, когда тот же лист уходит поставщику: наши цены ему знать
    незачем. Состояние живёт только на странице — на таблицу оно не влияет,
    ключ SWR от него не зависит, перезапрашивать нечего.
  */
  const [includePrices, setIncludePrices] = useState(true)

  /*
    Окно «Написать через бота»: открыто ли, чья заявка, набранный текст и исход
    отправки. Заявка переживает закрытие — окно уезжает с анимацией, и пустое
    имя в шапке мигнуло бы на выходе.
  */
  const [isMessageOpen, setIsMessageOpen] = useState(false)
  const [messageOrder, setMessageOrder] = useState<IAdminOrder | null>(null)
  const [messageText, setMessageText] = useState('')
  const [isSendingMessage, setIsSendingMessage] = useState(false)
  const [messageError, setMessageError] = useState<string | null>(null)

  /*
    Пагинация внизу таблицы: без прокрутки следующая страница начинается за
    верхним краем экрана, и владелец остаётся у кнопок, глядя на её хвост.
  */
  const goToPage = useCallback((next: number) => {
    setPage(next)
    scrollToTop()
  }, [])

  // Общий ключ со «Сборами» (`/admin/cycles`): список в фильтре не отстаёт от календаря.
  const { data: cycles } = useSWR(cyclesKey, () => listCycles())

  /*
    Открытый сбор берём у той же ручки, что и витрина, а не вычисляем по
    статусу из списка: статус переставляет планировщик, и только что созданный
    сбор ещё числится `UPCOMING`, хотя приём заявок по нему уже идёт.
  */
  const { cycle: activeCycle, isLoading: isActiveCycleLoading } = useActiveCycle()

  /*
    Действующий фильтр: выбор владельца, а до него — умолчание. `null` значит
    «ещё не знаем»: списки не приехали, и запрашивать заявки не за что.
  */
  const cycleId =
    chosenCycleId ??
    (cycles === undefined || isActiveCycleLoading ? null : defaultCycleId(cycles, activeCycle))

  /** Фильтр в том виде, в каком его понимает API: `undefined` — «все сборы». */
  const isWithoutCycle = cycleId === WITHOUT_CYCLE
  const cycleFilter = cycleId === null || cycleId === ALL || isWithoutCycle ? undefined : cycleId

  const {
    data,
    error: fetchError,
    mutate,
  } = useSWR(
    // Пока сбор не выбран, запроса нет: иначе первая выдача пришла бы за все сборы.
    cycleId === null ? null : adminOrdersKey(cycleId, status, page),
    () =>
      listAdminOrders({
        cycleId: cycleFilter,
        withoutCycle: isWithoutCycle,
        status: status === ALL ? undefined : (status as OrderStatus),
        page,
        pageSize: PAGE_SIZE,
      }),
    // Смена фильтра/страницы не должна сбрасывать таблицу в скелетон.
    { keepPreviousData: true }
  )

  // Опустевшая страница (последнюю заявку удалили или увели из фильтра) — назад.
  useClampedPage(data, page, setPage)

  /*
    Окно скидки держит заявку, с которой его открыли. Таблица перечитывается
    (после `order_changed` — сразу) — окно берёт свежую версию.
  */
  const { sync: syncDiscount } = discount

  useEffect(() => {
    if (data !== undefined) {
      syncDiscount(data.items)
    }
  }, [data, syncDiscount])

  /*
    Скелетон — только пока показывать нечего. `isLoading` из SWR считается по
    текущему ключу и на смене фильтра становится `true` даже с
    `keepPreviousData`, из-за чего таблица мигала скелетоном на каждый клик.

    Ошибка тоже снимает скелетон: данных не будет вовсе, и без этой половины
    условия под сообщением «Не получилось» крутилась вечная загрузка.
  */
  const isFirstLoad = data === undefined && fetchError === undefined

  const error = fetchError === undefined ? null : messageForError(fetchError, 'admin.orders')

  const handleStatusChange = async (order: IAdminOrder, next: OrderStatus): Promise<void> => {
    setBusyId(order.id)
    setActionError(null)

    try {
      // Статус из ответа, а не нажатый: оплата заявки из одних сертификатов
      // заканчивается «Выдана», а не тем, что выбрал владелец.
      const updated = await updateOrderStatus(order.id, next)
      notify({
        tone: 'success',
        title: 'Статус изменён',
        description: orderStatusLabel(updated.status),
      })
      await mutate()
      void globalMutate(isAdminOverviewKey)
    } catch (cause: unknown) {
      const message = messageForError(cause, 'admin.orders')

      setActionError(message)
      notify({ tone: 'danger', title: 'Не получилось', description: message })
    } finally {
      setBusyId(null)
    }
  }

  const handleDelete = async (order: IAdminOrder): Promise<void> => {
    const confirmed = await confirm({
      title: 'Удалить заявку?',
      description:
        'Заявка исчезнет вместе с составом и не попадёт в выгрузки. Если покупатель просто передумал, ему хватит отмены - там заявка остаётся видна.',
      confirmLabel: 'Удалить',
      tone: 'danger',
    })

    if (!confirmed) {
      return
    }

    setBusyId(order.id)
    setActionError(null)

    try {
      await deleteOrder(order.id)
      notify({ tone: 'success', title: 'Заявка удалена' })
      await mutate()
      void globalMutate(isAdminOverviewKey)
    } catch (cause: unknown) {
      const message = messageForError(cause, 'admin.orders')

      setActionError(message)
      notify({ tone: 'danger', title: 'Не получилось', description: message })
    } finally {
      setBusyId(null)
    }
  }

  const openMessage = (order: IAdminOrder): void => {
    // Текст не сбрасываем: окно закрыли случайно — набранное должно остаться.
    if (messageOrder?.id !== order.id) {
      setMessageText('')
    }
    setMessageError(null)
    setMessageOrder(order)
    setIsMessageOpen(true)
  }

  const closeMessage = (): void => {
    if (!isSendingMessage) {
      setIsMessageOpen(false)
    }
  }

  const handleSendMessage = async (): Promise<void> => {
    if (messageOrder === null) {
      return
    }

    setIsSendingMessage(true)
    setMessageError(null)

    try {
      await messageCustomer(messageOrder.id, messageText)
      notify({
        tone: 'success',
        title: 'Сообщение отправлено',
        description: messageOrder.customerName,
      })
      setIsMessageOpen(false)
      setMessageText('')
    } catch (cause: unknown) {
      setMessageError(messageForError(cause, 'admin.orders'))

      if (
        isApiError(cause) &&
        (cause.code === 'customer_blocked_bot' || cause.code === 'customer_not_in_bot')
      ) {
        void mutate()
      }
    } finally {
      setIsSendingMessage(false)
    }
  }

  const handleExport = async (): Promise<void> => {
    setIsExporting(true)
    setActionError(null)

    try {
      const filters = {
        cycleId: cycleFilter,
        withoutCycle: isWithoutCycle,
        status: status === ALL ? undefined : (status as OrderStatus),
        includePrices,
      }

      // В Telegram blob не сохраняется — там файл идёт по подписанной ссылке.
      if (needsLinkDownload()) {
        await openDownloadLink(
          await createExportLink({ kind: 'orders', ...filters }),
          'orders.xlsx'
        )
      } else {
        saveBlob(await downloadOrdersExport(filters), 'orders.xlsx')
      }
    } catch (cause: unknown) {
      const message = messageForError(cause, 'admin.export')

      setActionError(message)
      notify({ tone: 'danger', title: 'Выгрузка не выполнена', description: message })
    } finally {
      setIsExporting(false)
    }
  }

  /*
    Мемоизирован не ради самих вычислений, хотя `cycleLabel` и зовёт форматирование
    даты на каждый сбор: новый массив на каждый рендер — это новая идентичность
    пропа, от которой `Select` пересобирает свой внутренний список опций. А
    рендеров тут много: занятая строка, страница, статус, выгрузка, любая
    ревалидация SWR.
  */
  const cycleOptions = useMemo<ISelectOption[]>(
    () => [
      { value: ALL, label: 'Все сборы' },
      { value: WITHOUT_CYCLE, label: 'Без сбора' },
      ...(cycles ?? []).map(cycle => ({ value: cycle.id, label: cycleLabel(cycle) })),
    ],
    [cycles]
  )

  return (
    <AdminShell
      title="Заявки"
      summary="Состав и цены закрепляются в момент подтверждения - дальше они не меняются вслед за каталогом"
      actions={
        <div className={styles.row}>
          <Switch
            label="Цены"
            checked={includePrices}
            disabled={isExporting}
            onChange={setIncludePrices}
          />

          <Button isFullWidth="mobile" iconStart={<IconPlus />} onClick={draft.open}>
            Создать заявку
          </Button>

          <Button
            isFullWidth="mobile"
            variant="secondary"
            iconStart={<IconDownload />}
            isLoading={isExporting}
            onClick={() => {
              void handleExport()
            }}
          >
            Выгрузить в Excel
          </Button>
        </div>
      }
    >
      <div className={styles.filtersWide}>
        <Select
          label="Сбор"
          value={cycleId ?? ALL}
          options={cycleOptions}
          onChange={next => {
            setChosenCycleId(next)
            setPage(1)
          }}
        />

        <Select
          label="Статус"
          value={status}
          options={STATUS_OPTIONS}
          onChange={next => {
            setStatus(next)
            setPage(1)
          }}
        />
      </div>

      {(error ?? actionError) !== null && (
        <Alert tone="danger" title="Не получилось">
          {error ?? actionError}
        </Alert>
      )}

      <AdminOrdersTable
        orders={data?.items ?? []}
        isLoading={isFirstLoad}
        busyId={busyId}
        summary={data === undefined ? undefined : { orderCount: data.total, ...data.summary }}
        buildProductHref={slug => `/catalog/${slug}`}
        onStatusChange={(order, next) => {
          void handleStatusChange(order, next)
        }}
        onDelete={order => {
          void handleDelete(order)
        }}
        onMessage={openMessage}
        onEdit={edit.open}
        onDiscount={discount.open}
        emptyState={
          <EmptyState
            title="Заявок нет"
            description="С выбранными фильтрами ничего не нашлось. Попробуйте выбрать другой сбор или статус."
          />
        }
      />

      <AdminMessageDialog
        isOpen={isMessageOpen}
        customerName={messageOrder?.customerName ?? ''}
        orderNumber={messageOrder === null ? '' : adminOrderNumber(messageOrder.id)}
        value={messageText}
        onChange={setMessageText}
        maxLength={OWNER_MESSAGE_MAX_LENGTH}
        isBusy={isSendingMessage}
        error={messageError}
        onSend={() => {
          void handleSendMessage()
        }}
        onClose={closeMessage}
      />

      <AdminOrderDialog {...draft.dialog} />

      <AdminOrderEditDialog {...edit.dialog} />

      <AdminOrderDiscountDialog {...discount.dialog} />

      {data !== undefined && data.total > PAGE_SIZE && (
        <Pagination
          page={data.page}
          pageSize={data.pageSize}
          total={data.total}
          onChange={goToPage}
        />
      )}
    </AdminShell>
  )
}

export default AdminOrdersPage
