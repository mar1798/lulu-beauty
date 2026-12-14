import clsx from 'clsx'
import { type FC, type KeyboardEvent, type PointerEvent, useId, useRef, useState } from 'react'
import type {
  CertificateBoxAlign,
  CertificateBoxKey,
  IAdminCertificateTemplateEditorProps,
  IBasicStyling,
  ICertificateBox,
  ICertificateBoxes,
} from '../../types'
import { Button } from '../../atoms/button'
import { Checkbox } from '../../atoms/checkbox'
import { Chip } from '../../atoms/chip'
import { FileInput } from '../../atoms/file-input'
import { Input } from '../../atoms/input'
import { Select } from '../../atoms/select'
import { formatPrice } from '../../utils/money'
import {
  BOX_KEYS,
  BOX_LABELS,
  KEYBOARD_STEP,
  clampFontSize,
  isHexColor,
  moveBox,
  resizeBox,
  withBox,
} from '../../utils/certificateBoxes'
import * as styles from './AdminCertificateTemplateEditor.css'

/**
 * Шаблон PDF сертификата: картинка владельца и три рамки (код, номинал, срок) над ней.
 *
 * Рамки двигаются мышью или пальцем за тело и тянутся за угловую ручку; с клавиатуры -
 * стрелками (Shift меняет размер). Всё в долях картинки, как на бэкенде. Надпись в
 * рамке - образец, увеличенный по высоте сцены (`cqh`), поэтому на экране она ложится
 * так же, как ляжет на странице PDF; точный вид показывает «Пример PDF».
 *
 * Правки копятся здесь и уходят одним «Сохранить рамки». Родитель пересоздаёт редактор
 * (`key`) при смене картинки. Картинки и сети здесь нет: загрузка и скачивание - дело сайта.
 */

const SAMPLES: Record<CertificateBoxKey, string> = {
  code: 'GIFT-XXXX-XXXX',
  faceValue: formatPrice(500000),
  expiry: '31.12.2026',
}

const ALIGN_OPTIONS: { value: CertificateBoxAlign; label: string }[] = [
  { value: 'left', label: 'Слева' },
  { value: 'center', label: 'По центру' },
  { value: 'right', label: 'Справа' },
]

const PERCENT = 100

/** Размер шрифта в окошке - проценты высоты картинки, с точностью до десятой. */
const toPercentText = (fraction: number): string => String(Math.round(fraction * 1000) / 10)

type Gesture = {
  mode: 'move' | 'resize'
  key: CertificateBoxKey
  startX: number
  startY: number
  start: ICertificateBox
}

export const AdminCertificateTemplateEditor: FC<
  IAdminCertificateTemplateEditorProps & IBasicStyling
> = ({
  template,
  onUploadImage,
  onSaveBoxes,
  onPreview,
  onDelete,
  isBusy = false,
  isPreviewing = false,
  error,
  isReadOnly = false,
  className,
}) => {
  const [boxes, setBoxes] = useState<ICertificateBoxes | null>(template?.boxes ?? null)
  const [selected, setSelected] = useState<CertificateBoxKey>('code')
  const [sizeText, setSizeText] = useState<string | null>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const gesture = useRef<Gesture | null>(null)
  const headingId = useId()

  const isLocked = isBusy || isReadOnly
  const hasError = error !== undefined && error !== null && error !== ''
  const isDirty = template !== null && JSON.stringify(boxes) !== JSON.stringify(template.boxes)

  const update = (key: CertificateBoxKey, box: ICertificateBox): void => {
    setBoxes(current => (current === null ? current : withBox(current, key, box)))
  }

  const begin = (event: PointerEvent, key: CertificateBoxKey, mode: Gesture['mode']): void => {
    if (isLocked || boxes === null) {
      return
    }

    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    setSelected(key)
    gesture.current = {
      mode,
      key,
      startX: event.clientX,
      startY: event.clientY,
      start: boxes[key],
    }
  }

  const drag = (event: PointerEvent): void => {
    const active = gesture.current
    const rect = stageRef.current?.getBoundingClientRect()

    if (active === null || rect === undefined || rect.width === 0 || rect.height === 0) {
      return
    }

    const dx = (event.clientX - active.startX) / rect.width
    const dy = (event.clientY - active.startY) / rect.height

    update(
      active.key,
      active.mode === 'move' ? moveBox(active.start, dx, dy) : resizeBox(active.start, dx, dy)
    )
  }

  const end = (): void => {
    gesture.current = null
  }

  const onKeyDown = (event: KeyboardEvent, key: CertificateBoxKey): void => {
    if (isLocked || boxes === null) {
      return
    }

    const deltas: Record<string, [number, number]> = {
      ArrowLeft: [-KEYBOARD_STEP, 0],
      ArrowRight: [KEYBOARD_STEP, 0],
      ArrowUp: [0, -KEYBOARD_STEP],
      ArrowDown: [0, KEYBOARD_STEP],
    }
    const delta = deltas[event.key]

    if (delta === undefined) {
      return
    }

    event.preventDefault()
    update(
      key,
      event.shiftKey
        ? resizeBox(boxes[key], delta[0], delta[1])
        : moveBox(boxes[key], delta[0], delta[1])
    )
  }

  const current = boxes?.[selected]

  const changeSize = (text: string): void => {
    setSizeText(text)

    const percent = Number(text.replace(',', '.'))

    if (current !== undefined && text.trim() !== '' && Number.isFinite(percent)) {
      update(selected, { ...current, fontSize: clampFontSize(percent / PERCENT) })
    }
  }

  return (
    <section className={clsx(styles.container, className)} aria-labelledby={headingId}>
      <h2 className={styles.title} id={headingId}>
        Шаблон PDF
      </h2>

      {template === null || boxes === null ? (
        <>
          <p className={styles.lead}>
            Загрузите картинку сертификата - на ней в PDF появятся код, номинал и срок действия. Без
            шаблона покупатель получит только код сообщением.
          </p>
          <FileInput
            accept="image/png,image/jpeg,image/webp"
            buttonLabel="Загрузить картинку"
            hint="PNG, JPG или WebP, не меньше 400 пикселей по короткой стороне"
            disabled={isLocked}
            onSelect={files => {
              if (files[0] !== undefined) {
                onUploadImage(files[0])
              }
            }}
          />
        </>
      ) : (
        <>
          <p className={styles.lead} id={`${headingId}-hint`}>
            Перетащите рамки на места и потяните за угол, чтобы изменить размер. Стрелки двигают
            выбранную рамку, с Shift - меняют её размер. Если надпись не помещается в рамку по
            ширине, в PDF она уменьшится.
          </p>

          <div
            ref={stageRef}
            className={styles.stage}
            style={{ aspectRatio: `${template.widthPx} / ${template.heightPx}` }}
          >
            {/* Обычный img: виджеты не знают про next/image, а адрес файла - с нашего же хранилища. */}
            <img className={styles.image} src={template.imageUrl} alt="" draggable={false} />

            {BOX_KEYS.map(key => {
              const box = boxes[key]

              return (
                <div
                  key={key}
                  role="group"
                  tabIndex={0}
                  aria-label={`Рамка: ${BOX_LABELS[key]}`}
                  aria-describedby={`${headingId}-hint`}
                  className={clsx(styles.box, selected === key && styles.boxSelected)}
                  style={{
                    left: `${box.x * PERCENT}%`,
                    top: `${box.y * PERCENT}%`,
                    width: `${box.w * PERCENT}%`,
                    height: `${box.h * PERCENT}%`,
                    textAlign: box.align,
                    color: box.color,
                    fontWeight: box.bold ? 700 : 400,
                    // PDF ограничивает шрифт высотой рамки (apps/api/app/certificates/pdf.py) - здесь так же.
                    fontSize: `${Math.min(box.fontSize, box.h) * PERCENT}cqh`,
                  }}
                  onPointerDown={event => begin(event, key, 'move')}
                  onPointerMove={drag}
                  onPointerUp={end}
                  onPointerCancel={end}
                  onFocus={() => {
                    setSelected(key)
                    setSizeText(null)
                  }}
                  onKeyDown={event => onKeyDown(event, key)}
                >
                  <span className={styles.boxText}>{SAMPLES[key]}</span>
                  {selected === key && <span className={styles.tag}>{BOX_LABELS[key]}</span>}
                  {!isLocked && (
                    <span
                      className={styles.handle}
                      aria-hidden="true"
                      onPointerDown={event => begin(event, key, 'resize')}
                      onPointerMove={drag}
                      onPointerUp={end}
                      onPointerCancel={end}
                    />
                  )}
                </div>
              )
            })}
          </div>

          <div className={styles.tabs} role="group" aria-label="Выбор рамки">
            {BOX_KEYS.map(key => (
              <Chip
                key={key}
                label={BOX_LABELS[key]}
                isSelected={selected === key}
                onToggle={() => {
                  setSelected(key)
                  setSizeText(null)
                }}
              />
            ))}
          </div>

          {current !== undefined && (
            <div className={styles.controls}>
              <Input
                label="Размер шрифта, % высоты"
                type="text"
                inputMode="decimal"
                value={sizeText ?? toPercentText(current.fontSize)}
                disabled={isLocked}
                onChange={changeSize}
                onBlur={() => setSizeText(null)}
              />

              <Select
                label="Выравнивание"
                value={current.align}
                options={ALIGN_OPTIONS}
                disabled={isLocked}
                onChange={value => {
                  update(selected, { ...current, align: value as CertificateBoxAlign })
                }}
              />

              <div className={styles.colorField}>
                <label className={styles.colorLabel} htmlFor={`${headingId}-color`}>
                  Цвет
                </label>
                <input
                  id={`${headingId}-color`}
                  className={styles.colorInput}
                  type="color"
                  value={isHexColor(current.color) ? current.color : '#000000'}
                  disabled={isLocked}
                  onChange={event => {
                    update(selected, { ...current, color: event.target.value })
                  }}
                />
              </div>

              <Checkbox
                label="Жирный"
                checked={current.bold}
                disabled={isLocked}
                onChange={bold => {
                  update(selected, { ...current, bold })
                }}
              />
            </div>
          )}

          {hasError && (
            <span className={styles.error} role="alert">
              {error}
            </span>
          )}

          <div className={styles.actions}>
            <Button
              disabled={isLocked || !isDirty}
              isLoading={isBusy}
              onClick={() => {
                onSaveBoxes(boxes)
              }}
            >
              Сохранить рамки
            </Button>
            <Button
              variant="secondary"
              isLoading={isPreviewing}
              disabled={isBusy || isDirty}
              onClick={onPreview}
            >
              Пример PDF
            </Button>
            {!isReadOnly && (
              <>
                <FileInput
                  accept="image/png,image/jpeg,image/webp"
                  buttonLabel="Заменить картинку"
                  disabled={isLocked}
                  onSelect={files => {
                    if (files[0] !== undefined) {
                      onUploadImage(files[0])
                    }
                  }}
                />
                <Button variant="danger" disabled={isLocked} onClick={onDelete}>
                  Убрать шаблон
                </Button>
              </>
            )}
          </div>
          {isDirty && !isLocked && (
            <p className={styles.lead}>
              Есть несохранённые правки: «Пример PDF» покажет сохранённый вид.
            </p>
          )}
        </>
      )}

      {template === null && hasError && (
        <span className={styles.error} role="alert">
          {error}
        </span>
      )}
    </section>
  )
}
