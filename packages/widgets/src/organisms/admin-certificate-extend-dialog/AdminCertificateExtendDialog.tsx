import clsx from 'clsx'
import { type FC } from 'react'
import type { IAdminCertificateExtendDialogProps, IBasicStyling } from '../../types'
import { Alert } from '../../atoms/alert'
import { Button } from '../../atoms/button'
import { Input } from '../../atoms/input'
import { Text } from '../../atoms/text'
import { formatDate } from '../../utils/datetime'
import { Modal } from '../modal'
import * as styles from './AdminCertificateExtendDialog.css'

/**
 * Продление (и сокращение) срока сертификата: выбирается последний день, и
 * сертификат действует до конца этого дня по времени магазина.
 *
 * Границы повторяют бэкенд: не раньше сегодняшнего дня и не дальше чем через пять
 * лет (`MAX_EXTENSION` там - 5 × 366 суток). Клиентская проверка нужна, чтобы
 * не ходить на сервер за очевидным отказом; последнее слово всё равно за ним,
 * и его ответ показывается в окне. Окно не закрывается кликом мимо: выбранная
 * дата - набранный ввод.
 */

const MAX_EXTENSION_DAYS = 5 * 366

const DAY_MS = 24 * 60 * 60 * 1000

const toDay = (date: string): number | null => {
  const [year, month, day] = date.split('-').map(Number)

  if (![year, month, day].every(Number.isFinite)) {
    return null
  }

  return Date.UTC(year, month - 1, day)
}

const fromDay = (ms: number): string => new Date(ms).toISOString().slice(0, 'YYYY-MM-DD'.length)

/** Последний допустимый день: на сутки меньше предела сервера, чтобы не упереться в него. */
export const maxExtendDate = (today: string): string => {
  const base = toDay(today)

  return base === null ? '' : fromDay(base + (MAX_EXTENSION_DAYS - 1) * DAY_MS)
}

/** `date` плюс `count` месяцев; если в том месяце такого числа нет, берётся его последний день. */
export const addMonths = (date: string, count: number): string => {
  const [year, month, day] = date.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year, month + count, 0)).getUTCDate()

  return fromDay(Date.UTC(year, month - 1 + count, Math.min(day, lastDay)))
}

/**
 * Дата по умолчанию: действующий сертификат продлевается на месяц от текущего
 * срока, истёкший - на месяц от сегодняшнего дня (дальше владелец выберет сам).
 */
export const defaultExtendDate = (validUntilDate: string, today: string): string => {
  const base = toDay(validUntilDate)
  const now = toDay(today)

  if (base === null || now === null) {
    return today
  }

  const candidate = addMonths(base < now ? today : validUntilDate, 1)
  const max = maxExtendDate(today)

  return candidate > max ? max : candidate
}

/** Текст ошибки выбранной даты или `null`, если дата подходит. */
export const extendDateError = (value: string, today: string): string | null => {
  if (toDay(value) === null) {
    return 'Выберите дату'
  }

  if (value < today) {
    return 'Дата уже прошла - выберите сегодняшний день или позже'
  }

  if (value > maxExtendDate(today)) {
    return 'Не дальше чем через пять лет'
  }

  return null
}

export const AdminCertificateExtendDialog: FC<
  IAdminCertificateExtendDialogProps & IBasicStyling
> = ({
  isOpen,
  code,
  value,
  onChange,
  today,
  isBusy = false,
  error = null,
  onSubmit,
  onClose,
  className,
}) => {
  const dateError = extendDateError(value, today)
  const shownDate = dateError === null ? formatDate(`${value}T12:00:00Z`) : null

  return (
    <Modal
      className={clsx(styles.container, className)}
      isOpen={isOpen}
      onClose={onClose}
      title="Продлить сертификат"
      size="sm"
      isDismissable={false}
      footer={
        <>
          <Button variant="secondary" disabled={isBusy} onClick={onClose}>
            Отмена
          </Button>
          <Button isLoading={isBusy} disabled={dateError !== null} onClick={onSubmit}>
            Сохранить срок
          </Button>
        </>
      }
    >
      <div className={styles.body}>
        <Text tone="secondary">
          Сертификат {code}. Он действует до конца выбранного дня. Срок можно и сократить, но не
          раньше сегодняшнего дня.
        </Text>

        <Input
          label="Действует до"
          type="date"
          value={value}
          onChange={onChange}
          disabled={isBusy}
          required={true}
          min={today}
          max={maxExtendDate(today)}
          error={value === '' ? null : dateError}
          hint={shownDate === null ? undefined : `Последний день - ${shownDate}`}
        />

        {error !== null && (
          <Alert tone="danger" title="Не получилось">
            {error}
          </Alert>
        )}
      </div>
    </Modal>
  )
}
