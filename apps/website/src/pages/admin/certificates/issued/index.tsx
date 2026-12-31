import React, { useCallback, useState } from 'react'
import useSWR, { mutate as globalMutate } from 'swr'
import type { IAdminCertificate, ISelectOption, MyCertificateState } from 'widgets/types'
import { Alert, Badge, Button, Select } from 'widgets/atoms'
import { EmptyState, Pagination, SearchField } from 'widgets/molecules'
import {
  AdminCertificateExtendDialog,
  AdminCertificateGrantDialog,
  AdminIssuedCertificatesTable,
  defaultExtendDate,
} from 'widgets/organisms'
import { useConfirm, useToast } from 'widgets/contexts'
import { formatPrice, storeToday, toStoreParts } from 'widgets/utils'
import { IconPlus } from 'widgets/svg'
import { AdminCertificatesTabs } from '@/components/AdminCertificatesTabs'
import { AdminShell } from '@/layouts/AdminShell'
import { useCertificateGrant } from '@/hooks/useCertificateGrant'
import { useClampedPage } from '@/hooks/useClampedPage'
import {
  enumParam,
  pageParam,
  textParam,
  useQueryParams,
  useQueryTextInput,
} from '@/hooks/useQueryParams'
import { isApiError, messageForError, type ErrorScope } from '@/services/apiErrors'
import {
  extendCertificate,
  listAdminCertificates,
  revokeCertificate,
} from '@/services/endpoints/certificates'
import { adminCertificatesKey, isAdminCertificatesKey } from '@/services/swrKeys'
import { scrollToTop } from '@/utils/scroll'
import * as styles from '@/styles/admin.css'

/**
 * Раздел «Сертификаты», вкладка «Выпущенные»: реестр кодов - кому выдан, номинал,
 * остаток, срок, состояние - с фильтрами и действиями «Продлить» и «Отозвать».
 * Кнопка «Выдать сертификат» дарит новый код без заявки (`useCertificateGrant`).
 *
 * Фильтры и страница лежат в адресе, как у списка пользователей. Состояние
 * (`EXPIRED`, `SPENT`) считает бэкенд на момент ответа, поэтому после любого
 * действия перечитываются все страницы реестра и сводка, а не правится одна строка.
 *
 * Отзыв частично потраченного бэкенд отклоняет (`certificate_partially_used`):
 * страница спрашивает второй раз - «Отозвать остаток?» - и повторяет с `remainder`.
 * Покупателю об отзыве бот не пишет, договаривается владелец.
 */

const PAGE_SIZE = 20

const SEARCH_DELAY_MS = 300

type StateFilter = MyCertificateState | 'ALL'

const STATE_VALUES: readonly StateFilter[] = ['ALL', 'ACTIVE', 'EXPIRED', 'REVOKED', 'SPENT']

const STATE_OPTIONS: ISelectOption[] = [
  { value: 'ALL', label: 'Все' },
  { value: 'ACTIVE', label: 'Действуют' },
  { value: 'EXPIRED', label: 'Истекли' },
  { value: 'REVOKED', label: 'Отозваны' },
  { value: 'SPENT', label: 'Потрачены' },
]

/** Окно продления: сертификат, выбранная дата и исход последней попытки. */
interface IExtendState {
  certificate: IAdminCertificate
  value: string
  today: string
  error: string | null
}

const AdminIssuedCertificatesPage: React.FC = () => {
  const { notify } = useToast()
  const { confirm } = useConfirm()
  const grant = useCertificateGrant()

  const [{ state, buyer, code, page }, setParams] = useQueryParams({
    state: enumParam(STATE_VALUES, 'ALL'),
    buyer: textParam,
    code: textParam,
    page: pageParam,
  })

  const commitBuyer = useCallback(
    (next: string) => {
      setParams({ buyer: next, page: 1 }, { replace: true })
    },
    [setParams]
  )
  const commitCode = useCallback(
    (next: string) => {
      setParams({ code: next, page: 1 }, { replace: true })
    },
    [setParams]
  )

  const [buyerText, setBuyerText] = useQueryTextInput(buyer, commitBuyer, SEARCH_DELAY_MS)
  const [codeText, setCodeText] = useQueryTextInput(code, commitCode, SEARCH_DELAY_MS)

  const goToPage = useCallback(
    (next: number) => {
      setParams({ page: next }, { scroll: false })
      scrollToTop()
    },
    [setParams]
  )

  const replacePage = useCallback(
    (next: number) => {
      setParams({ page: next }, { replace: true })
    },
    [setParams]
  )

  const [busyId, setBusyId] = useState<string | null>(null)
  // Ошибка действия помнит выдачу, в которой случилась: в другой она не показывается.
  const viewKey = `${state}|${buyer}|${code}|${page}`
  const [actionFailure, setActionFailure] = useState<{ message: string; viewKey: string } | null>(
    null
  )
  const actionError = actionFailure?.viewKey === viewKey ? actionFailure.message : null
  const setActionError = (message: string | null): void => {
    setActionFailure(message === null ? null : { message, viewKey })
  }
  const [extend, setExtend] = useState<IExtendState | null>(null)
  const [isExtendOpen, setIsExtendOpen] = useState(false)

  const {
    data,
    error: fetchError,
    mutate,
  } = useSWR(
    adminCertificatesKey(state, buyer, code, page),
    () =>
      listAdminCertificates({
        state: state === 'ALL' ? undefined : state,
        buyer: buyer === '' ? undefined : buyer,
        code: code === '' ? undefined : code,
        page,
        pageSize: PAGE_SIZE,
      }),
    // Смена фильтра или страницы не роняет таблицу в скелетон.
    { keepPreviousData: true }
  )

  useClampedPage(data, page, replacePage)

  // Набранное ещё не доехало до адреса: прошлая выдача под новым словом читалась бы как ответ.
  const isSearching = buyerText !== buyer || codeText !== code

  const error =
    fetchError === undefined ? null : messageForError(fetchError, 'admin.certificates.register')

  const refresh = useCallback(async (): Promise<void> => {
    await globalMutate(isAdminCertificatesKey)
  }, [])

  const handleCopy = useCallback(
    (certificate: IAdminCertificate): void => {
      void (async (): Promise<void> => {
        try {
          await navigator.clipboard.writeText(certificate.code)
          notify({ tone: 'success', title: 'Код скопирован', description: certificate.code })
        } catch {
          // Без доступа к буферу (http): код виден в строке, его можно выделить вручную.
          notify({
            tone: 'warning',
            title: 'Не удалось скопировать',
            description: 'Выделите код в списке и скопируйте вручную',
          })
        }
      })()
    },
    [notify]
  )

  const fail = (cause: unknown, scope: ErrorScope): void => {
    const message = messageForError(cause, scope)

    setActionError(message)
    notify({ tone: 'danger', title: 'Не получилось', description: message })
  }

  const handleRevoke = async (certificate: IAdminCertificate): Promise<void> => {
    const confirmed = await confirm({
      title: 'Отозвать сертификат?',
      description: `${certificate.code} перестанет действовать: по нему нельзя будет оплатить заявку. Покупателю бот об этом не напишет.`,
      confirmLabel: 'Отозвать',
    })

    if (!confirmed) {
      return
    }

    setBusyId(certificate.id)
    setActionError(null)

    try {
      try {
        await revokeCertificate(certificate.id)
      } catch (cause: unknown) {
        if (!isApiError(cause) || cause.code !== 'certificate_partially_used') {
          throw cause
        }

        // Часть суммы уже потрачена: отзываться может только остаток, и это отдельное решение.
        const confirmedRemainder = await confirm({
          title: 'Отозвать остаток?',
          description: `По ${certificate.code} уже есть списания. Остаток ${formatPrice(certificate.balanceCents)} будет отозван, потраченное останется в заявках.`,
          confirmLabel: 'Отозвать остаток',
        })

        if (!confirmedRemainder) {
          return
        }

        await revokeCertificate(certificate.id, true)
      }

      notify({ tone: 'success', title: 'Сертификат отозван', description: certificate.code })
      await refresh()
    } catch (cause: unknown) {
      fail(cause, 'admin.certificate.revoke')
    } finally {
      setBusyId(null)
    }
  }

  const openExtend = (certificate: IAdminCertificate): void => {
    const today = storeToday().date

    setExtend({
      certificate,
      value: defaultExtendDate(toStoreParts(certificate.validUntil)?.date ?? today, today),
      today,
      error: null,
    })
    setIsExtendOpen(true)
  }

  const submitExtend = async (): Promise<void> => {
    if (extend === null) {
      return
    }

    setBusyId(extend.certificate.id)
    setActionError(null)
    setExtend({ ...extend, error: null })

    try {
      await extendCertificate(extend.certificate.id, extend.value)
      notify({
        tone: 'success',
        title: 'Срок изменён',
        description: extend.certificate.code,
      })
      setIsExtendOpen(false)
      setActionError(null)
      await refresh()
    } catch (cause: unknown) {
      // Ответ остаётся в окне: выбранная дата на месте, можно поправить и повторить.
      setExtend({ ...extend, error: messageForError(cause, 'admin.certificate.extend') })
    } finally {
      setBusyId(null)
    }
  }

  const summary = data?.summary

  return (
    <AdminShell
      title="Сертификаты"
      summary="Подарочные сертификаты: выпущенные коды, срок и остаток"
      actions={
        <Button isFullWidth="mobile" iconStart={<IconPlus />} onClick={grant.open}>
          Выдать сертификат
        </Button>
      }
    >
      <AdminCertificatesTabs currentHref="/admin/certificates/issued" />

      {/* Сводка не в `actions`: тот блок макета не сжимается, и страница прокручивалась бы вбок. */}
      {summary !== undefined && (
        <div className={styles.row}>
          <Badge tone="success">Всего действующих: {summary.activeCount}</Badge>
          <Badge>Общий остаток: {formatPrice(summary.outstandingCents)}</Badge>
        </div>
      )}

      <div className={styles.filtersWide}>
        <Select
          label="Состояние"
          value={state}
          options={STATE_OPTIONS}
          onChange={next => {
            setParams({ state: next as StateFilter, page: 1 })
          }}
        />

        <SearchField
          label="Код"
          value={codeText}
          onChange={setCodeText}
          placeholder="Код сертификата"
          maxLength={64}
          isBusy={isSearching}
        />

        <SearchField
          label="Покупатель"
          value={buyerText}
          onChange={setBuyerText}
          placeholder="Имя или телефон покупателя"
          maxLength={255}
          isBusy={isSearching}
        />
      </div>

      {(error ?? actionError) !== null && (
        <Alert
          tone="danger"
          title="Не получилось"
          action={
            error === null ? undefined : (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  void mutate()
                }}
              >
                Повторить
              </Button>
            )
          }
        >
          {error ?? actionError}
        </Alert>
      )}

      <AdminIssuedCertificatesTable
        certificates={data?.items ?? []}
        // Своего адреса у заявки в админке нет: номер показывается текстом.
        buildOrderHref={() => null}
        isLoading={(data === undefined && error === null) || isSearching}
        busyId={busyId}
        onCopy={handleCopy}
        onExtend={openExtend}
        onRevoke={certificate => {
          void handleRevoke(certificate)
        }}
        emptyState={
          <EmptyState
            title="Сертификатов не нашлось"
            description={
              state === 'ALL' && buyer === '' && code === ''
                ? 'Коды появляются, когда оплачена заявка с сертификатом или вы выдали его сами'
                : 'По этим фильтрам ничего нет. Сбросьте часть условий.'
            }
          />
        }
      />

      {data !== undefined && data.total > PAGE_SIZE && (
        <Pagination page={page} total={data.total} pageSize={PAGE_SIZE} onChange={goToPage} />
      )}

      {extend !== null && (
        <AdminCertificateExtendDialog
          isOpen={isExtendOpen}
          code={extend.certificate.code}
          value={extend.value}
          today={extend.today}
          onChange={next => {
            setExtend({ ...extend, value: next, error: null })
          }}
          isBusy={busyId === extend.certificate.id}
          error={extend.error}
          onSubmit={() => {
            void submitExtend()
          }}
          onClose={() => {
            setIsExtendOpen(false)
          }}
        />
      )}

      <AdminCertificateGrantDialog {...grant.dialog} />
    </AdminShell>
  )
}

export default AdminIssuedCertificatesPage
