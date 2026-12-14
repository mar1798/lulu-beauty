import type { CertificateBoxKey, ICertificateBox, ICertificateBoxes } from '../types'

/**
 * Геометрия рамок шаблона PDF. Всё в долях картинки (0-1): тот же язык, что у бэкенда,
 * поэтому перевод в пиксели нужен только при перетаскивании.
 */

/** Рамка уже этого не нужна и не сохранится: бэкенд отвергает стороны меньше. */
export const MIN_BOX_SIDE = 0.01

/** Границы размера шрифта (доля высоты картинки) - те же, что проверяет бэкенд. */
export const MIN_FONT_SIZE = 0.005
export const MAX_FONT_SIZE = 0.2

/** Шаг стрелок на клавиатуре: доля картинки; с Shift - рамка меняет размер, а не место. */
export const KEYBOARD_STEP = 0.005

export const BOX_KEYS: CertificateBoxKey[] = ['code', 'faceValue', 'expiry']

export const BOX_LABELS: Record<CertificateBoxKey, string> = {
  code: 'Код',
  faceValue: 'Номинал',
  expiry: 'Срок действия',
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max)

/** Рамка сдвинута на долю картинки и удержана внутри неё. */
export const moveBox = (box: ICertificateBox, dx: number, dy: number): ICertificateBox => ({
  ...box,
  x: clamp(box.x + dx, 0, 1 - box.w),
  y: clamp(box.y + dy, 0, 1 - box.h),
})

/** Правый нижний угол сдвинут на долю картинки; левый верхний на месте. */
export const resizeBox = (box: ICertificateBox, dw: number, dh: number): ICertificateBox => ({
  ...box,
  w: clamp(box.w + dw, MIN_BOX_SIDE, 1 - box.x),
  h: clamp(box.h + dh, MIN_BOX_SIDE, 1 - box.y),
})

export const clampFontSize = (size: number): number => clamp(size, MIN_FONT_SIZE, MAX_FONT_SIZE)

/** `#RRGGBB` - единственная запись цвета, которую принимает бэкенд. */
export const isHexColor = (value: string): boolean => /^#[0-9a-fA-F]{6}$/.test(value)

export const withBox = (
  boxes: ICertificateBoxes,
  key: CertificateBoxKey,
  box: ICertificateBox
): ICertificateBoxes => ({ ...boxes, [key]: box })
