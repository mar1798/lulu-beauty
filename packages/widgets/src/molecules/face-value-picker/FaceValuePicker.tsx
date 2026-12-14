import clsx from 'clsx'
import { type FC, type KeyboardEvent, useId, useRef } from 'react'
import type { IBasicStyling, IFaceValuePickerProps } from '../../types'
import { formatAmount, formatPrice } from '../../utils/money'
import { Text } from '../../atoms/text'
import * as styles from './FaceValuePicker.css'

/**
 * Переключатель номинала подарочного сертификата - радиогруппа, как объём на
 * странице товара: стрелки ходят по доступным, Tab - одна остановка.
 *
 * Кончившийся номинал погашен и не выбирается: цена у сертификата и есть
 * номинал, узнавать о нём больше нечего. Подписана группа словом «Номинал» и,
 * если задан `labelledBy`, названием дизайна перед ним. Выбор живёт снаружи:
 * его держит карточка или страница, от него зависит и кнопка «В корзину».
 */
export const FaceValuePicker: FC<IFaceValuePickerProps & IBasicStyling> = ({
  faceValues,
  selectedId,
  onSelect,
  labelledBy,
  className,
}) => {
  const id = useId()
  const buttons = useRef(new Map<string, HTMLButtonElement>())
  const available = faceValues.filter(faceValue => faceValue.inStock)
  const hasSelection = available.some(faceValue => faceValue.id === selectedId)
  const tabStopId = hasSelection ? selectedId : (available[0]?.id ?? null)

  const move = (fromId: string, step: number): void => {
    const current = available.findIndex(faceValue => faceValue.id === fromId)
    const target = available[(current + step + available.length) % available.length]

    if (current === -1 || target === undefined) {
      return
    }

    onSelect(target.id)
    buttons.current.get(target.id)?.focus()
  }

  const jumpTo = (target: (typeof available)[number] | undefined): void => {
    if (target === undefined) {
      return
    }

    onSelect(target.id)
    buttons.current.get(target.id)?.focus()
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, optionId: string): void => {
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      jumpTo(event.key === 'Home' ? available[0] : available[available.length - 1])

      return
    }

    const steps: Record<string, number> = {
      ArrowRight: 1,
      ArrowDown: 1,
      ArrowLeft: -1,
      ArrowUp: -1,
    }
    const step = steps[event.key]

    if (step !== undefined) {
      event.preventDefault()
      move(optionId, step)
    }
  }

  return (
    <div className={clsx(styles.container, className)}>
      <Text as="span" id={`${id}-label`} size="sm" tone="secondary">
        Сумма
      </Text>
      <div
        className={styles.options}
        role="radiogroup"
        aria-labelledby={labelledBy === undefined ? `${id}-label` : `${labelledBy} ${id}-label`}
      >
        {faceValues.map(faceValue => (
          <button
            key={faceValue.id}
            ref={node => {
              if (node === null) {
                buttons.current.delete(faceValue.id)
              } else {
                buttons.current.set(faceValue.id, node)
              }
            }}
            type="button"
            role="radio"
            className={styles.option}
            aria-checked={faceValue.id === selectedId}
            // На бейдже только число: валюта и так понятна. Скринридеру - сумма целиком.
            aria-label={formatPrice(faceValue.faceValueCents)}
            disabled={!faceValue.inStock}
            tabIndex={faceValue.id === tabStopId ? 0 : -1}
            onClick={() => onSelect(faceValue.id)}
            onKeyDown={event => handleKeyDown(event, faceValue.id)}
          >
            <Text as="span" className={styles.optionLabel} size="sm" weight="semibold">
              {formatAmount(faceValue.faceValueCents)}
            </Text>
          </button>
        ))}
      </div>
    </div>
  )
}
