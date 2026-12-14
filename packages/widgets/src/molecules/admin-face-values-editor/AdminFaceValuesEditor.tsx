import clsx from 'clsx'
import { type FC, useEffect, useRef } from 'react'
import type { IAdminFaceValuesEditorProps, IBasicStyling, IFaceValueRow } from '../../types'
import { IconTrash } from '../../svg/icons'
import { Alert } from '../../atoms/alert'
import { Button } from '../../atoms/button'
import { IconButton } from '../../atoms/icon-button'
import { Input } from '../../atoms/input'
import { Switch } from '../../atoms/switch'
import { Text } from '../../atoms/text'
import { VisuallyHidden } from '../../atoms/visually-hidden'
import { formatPrice } from '../../utils/money'
import { MAX_FACE_VALUES, newFaceValueRow, rowCents } from '../../utils/faceValues'
import * as styles from './AdminFaceValuesEditor.css'

/** Сумма для скринридера у переключателя: сохранённая, набранная или «строка N». */
const switchAmount = (row: IFaceValueRow, index: number): string => {
  const cents = rowCents(row)

  return cents === null || cents <= 0 ? `строка ${index + 1}` : formatPrice(cents)
}

/**
 * Номиналы дизайна сертификата: строки «добавить / убрать», без правки суммы.
 *
 * Сохранённый номинал неизменяем (бэкенд отвечает `409
 * certificate_face_value_immutable`): его сумма показана текстом, у строки
 * есть только наличие и «убрать». Хотите другую сумму - уберите строку и
 * добавьте новую. Новая строка - поле «Номинал, сом» (целые сомы, только цифры).
 *
 * Последнюю строку убрать нельзя: у дизайна всегда хотя бы один номинал.
 * Проверки сумм - в `utils/faceValues` (их считает форма, здесь только показ).
 */
export const AdminFaceValuesEditor: FC<IAdminFaceValuesEditorProps & IBasicStyling> = ({
  rows,
  onChange,
  rowErrors = [],
  error,
  className,
}) => {
  const containerRef = useRef<HTMLFieldSetElement>(null)
  // Индекс убранной строки: после перерисовки фокус уходит на строку, занявшую её место.
  const focusAfterRemove = useRef<number | null>(null)

  useEffect(() => {
    const index = focusAfterRemove.current

    if (index === null) {
      return
    }

    focusAfterRemove.current = null

    const container = containerRef.current

    if (container === null) {
      return
    }

    const rowElements = container.querySelectorAll<HTMLElement>('[data-face-value-row]')
    const target = rowElements[Math.min(index, rowElements.length - 1)]
    const control = target?.querySelector<HTMLElement>('input, button')

    if (control !== undefined && control !== null) {
      control.focus()

      return
    }

    // Строк не осталось: к «Добавить номинал», последней кнопке набора.
    const buttons = container.querySelectorAll<HTMLElement>(':scope > button')

    buttons[buttons.length - 1]?.focus()
  }, [rows])

  const update = (index: number, patch: Partial<IFaceValueRow>): void => {
    onChange(rows.map((row, other) => (other === index ? { ...row, ...patch } : row)))
  }

  return (
    <fieldset ref={containerRef} className={clsx(styles.container, className)}>
      <legend className={styles.legend}>Номиналы</legend>

      <Text tone="secondary" size="sm">
        Сумма номинала не меняется: чтобы заменить её, уберите строку и добавьте новую. Убранный
        номинал пропадёт из заявок, которые ещё не подтверждены.
      </Text>

      {rows.map((row, index) => (
        <div key={row.key} className={styles.row} data-face-value-row={true}>
          {row.id === undefined ? (
            <Input
              label="Номинал, сом"
              value={row.price}
              inputMode="numeric"
              required={true}
              error={rowErrors[index] ?? null}
              onChange={next => {
                update(index, { price: next.replace(/\D/g, '') })
              }}
            />
          ) : (
            <div className={styles.amount}>
              {formatPrice(row.faceValueCents ?? 0)}
              <span className={styles.amountNote}>Сохранённый номинал</span>
            </div>
          )}

          <div className={styles.controls}>
            <Switch
              label={
                <>
                  В наличии
                  <VisuallyHidden>: {switchAmount(row, index)}</VisuallyHidden>
                </>
              }
              checked={row.inStock}
              onChange={next => {
                update(index, { inStock: next })
              }}
            />

            {rows.length > 1 && (
              <IconButton
                icon={<IconTrash />}
                label={
                  row.id === undefined
                    ? `Убрать строку ${index + 1}`
                    : `Убрать номинал ${formatPrice(row.faceValueCents ?? 0)}`
                }
                size="sm"
                variant="danger"
                onClick={() => {
                  focusAfterRemove.current = index
                  onChange(rows.filter((_row, other) => other !== index))
                }}
              />
            )}
          </div>
        </div>
      ))}

      {error !== undefined && error !== null && (
        <Alert tone="danger" title="Номиналы">
          {error}
        </Alert>
      )}

      <Button
        variant="secondary"
        size="sm"
        type="button"
        disabled={rows.length >= MAX_FACE_VALUES}
        onClick={() => {
          onChange([...rows, newFaceValueRow()])
        }}
      >
        Добавить номинал
      </Button>
    </fieldset>
  )
}
