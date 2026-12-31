import clsx from 'clsx'
import { type FC, useEffect, useState } from 'react'
import type { IAdminCertificateGrantDialogProps, IBasicStyling, ISelectOption } from '../../types'
import { Alert } from '../../atoms/alert'
import { Button } from '../../atoms/button'
import { Input } from '../../atoms/input'
import { Select } from '../../atoms/select'
import { Textarea } from '../../atoms/textarea'
import { CustomerSelect } from '../../molecules/customer-select'
import { formatDate } from '../../utils/datetime'
import { formatPrice } from '../../utils/money'
import { addMonths, extendDateError, maxExtendDate } from '../admin-certificate-extend-dialog'
import { Modal } from '../modal'
import * as styles from './AdminCertificateGrantDialog.css'

/**
 * Выдача сертификата в подарок: кому, какой дизайн и номинал, последний день,
 * заметка для админки и сообщение получателю.
 *
 * Набранное живёт в окне и сбрасывается только при открытии: ошибка сервера
 * его не трогает. Получателя ведёт страница (`customerSelect`). Номинал «нет в
 * наличии» выбрать можно: подарок не зависит от витрины. Границы срока - те же,
 * что у продления. Окно не закрывается кликом мимо: за ним набранное.
 */

const DEFAULT_TERM_MONTHS = 3

/** Предел заметки и сообщения, как у бэкенда. */
export const GRANT_TEXT_MAX_LENGTH = 300

interface IFields {
  designId: string
  variantId: string
  validUntil: string
  note: string
  message: string
}

const initialFields = (today: string): IFields => ({
  designId: '',
  variantId: '',
  validUntil: addMonths(today, DEFAULT_TERM_MONTHS),
  note: '',
  message: '',
})

const textOrNull = (value: string): string | null => value.trim() || null

export const AdminCertificateGrantDialog: FC<IAdminCertificateGrantDialogProps & IBasicStyling> = ({
  isOpen,
  customerSelect,
  designs,
  designsError = null,
  today,
  isBusy = false,
  error = null,
  onSubmit,
  onClose,
  className,
}) => {
  const [fields, setFields] = useState<IFields>(() => initialFields(today))

  useEffect(() => {
    if (isOpen) {
      setFields(initialFields(today))
    }
    // `today` не слушаем: смена суток при открытом окне не должна стирать набранное.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen])

  const change = (patch: Partial<IFields>): void => {
    setFields(current => ({ ...current, ...patch }))
  }

  const offered = (designs ?? []).filter(item => item.deletedAt === null)
  // Выбор, пропавший из списка (дизайны перечитали), считается несделанным.
  const design = offered.find(item => item.id === fields.designId)
  const faceValue = design?.faceValues.find(item => item.id === fields.variantId)

  const designOptions: ISelectOption[] = offered.map(item => ({
    value: item.id,
    label: item.name,
  }))
  const faceValueOptions: ISelectOption[] = [...(design?.faceValues ?? [])]
    .sort((first, second) => first.faceValueCents - second.faceValueCents)
    .map(item => ({
      value: item.id,
      label: `${formatPrice(item.faceValueCents)}${item.inStock ? '' : ' (нет в наличии)'}`,
    }))

  const recipient = customerSelect.value
  const dateError = extendDateError(fields.validUntil, today)
  const shownDate = dateError === null ? formatDate(`${fields.validUntil}T12:00:00Z`) : null
  const isReady =
    recipient !== null && design !== undefined && faceValue !== undefined && dateError === null

  const handleSubmit = (): void => {
    if (!isReady) {
      return
    }

    onSubmit({
      userId: recipient.id,
      designId: design.id,
      variantId: faceValue.id,
      validUntil: fields.validUntil,
      note: textOrNull(fields.note),
      message: textOrNull(fields.message),
    })
  }

  return (
    <Modal
      className={clsx(styles.container, className)}
      isOpen={isOpen}
      onClose={onClose}
      title="Выдать сертификат"
      size="md"
      isDismissable={false}
      footer={
        <>
          <Button variant="secondary" disabled={isBusy} onClick={onClose}>
            Отмена
          </Button>
          <Button isLoading={isBusy} disabled={!isReady} onClick={handleSubmit}>
            Выдать
          </Button>
        </>
      }
    >
      <div className={styles.body}>
        <CustomerSelect {...customerSelect} label="Клиент" disabled={isBusy} />

        {recipient !== null && !recipient.telegramLinked && (
          <Alert tone="warning" title="Клиент не в боте">
            Сообщение о сертификате ему не придёт - передайте код самостоятельно, он будет в
            реестре.
          </Alert>
        )}

        {designsError !== null && (
          <Alert tone="danger" title="Дизайны не загрузились">
            {designsError}
          </Alert>
        )}

        <div className={styles.pair}>
          <Select
            label="Дизайн"
            value={design?.id ?? ''}
            options={designOptions}
            placeholder={
              designs === null && designsError === null ? 'Загружаем…' : 'Выберите дизайн'
            }
            hint={designs !== null && offered.length === 0 ? 'Нет действующих дизайнов' : undefined}
            required={true}
            disabled={isBusy || offered.length === 0}
            onChange={designId => {
              change({ designId, variantId: '' })
            }}
          />

          <Select
            label="Номинал"
            value={faceValue?.id ?? ''}
            options={faceValueOptions}
            placeholder="Выберите номинал"
            required={true}
            disabled={isBusy || design === undefined}
            onChange={variantId => {
              change({ variantId })
            }}
          />
        </div>

        <Input
          label="Действует до"
          type="date"
          value={fields.validUntil}
          onChange={validUntil => {
            change({ validUntil })
          }}
          disabled={isBusy}
          required={true}
          min={today}
          max={maxExtendDate(today)}
          error={fields.validUntil === '' ? null : dateError}
          hint={shownDate === null ? undefined : `Последний день - ${shownDate}`}
        />

        <Textarea
          label="За что"
          hint="Видно только в админке"
          value={fields.note}
          rows={2}
          maxLength={GRANT_TEXT_MAX_LENGTH}
          disabled={isBusy}
          onChange={note => {
            change({ note })
          }}
        />

        <Textarea
          label="Сообщение получателю"
          hint="Придёт в боте и будет на карточке сертификата в разделе «Промокоды»"
          value={fields.message}
          rows={3}
          maxLength={GRANT_TEXT_MAX_LENGTH}
          disabled={isBusy}
          onChange={message => {
            change({ message })
          }}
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
