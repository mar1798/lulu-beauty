import type { ICertificateDesign, ICertificateFaceValueInput, IFaceValueRow } from '../types'
import { MAX_PRICE_CENTS, parsePrice } from './priceInput'

/**
 * Список номиналов в форме дизайна сертификата. Пределы повторяют бэкенд:
 * `MAX_PRODUCT_VARIANTS` и `face_value_invalid`.
 */
export const MAX_FACE_VALUES = 100

let nextRowKey = 0

const makeKey = (): string => {
  nextRowKey += 1

  return `face-value-${nextRowKey}`
}

/** Пустая новая строка. */
export const newFaceValueRow = (): IFaceValueRow => ({
  key: makeKey(),
  faceValueCents: null,
  price: '',
  inStock: true,
})

/** Строки формы по сохранённому дизайну; у нового дизайна - одна пустая. */
export const toFaceValueRows = (design?: ICertificateDesign): IFaceValueRow[] =>
  design === undefined || design.faceValues.length === 0
    ? [newFaceValueRow()]
    : design.faceValues.map(value => ({
        key: makeKey(),
        id: value.id,
        faceValueCents: value.faceValueCents,
        price: '',
        inStock: value.inStock,
      }))

/** Сумма строки в копейках: у сохранённой - она сама, у новой - набранная; `null`, если не число. */
export const rowCents = (row: IFaceValueRow): number | null =>
  row.id === undefined ? parsePrice(row.price) : row.faceValueCents

export interface IFaceValuesValidation {
  rowErrors: (string | null)[]
  listError: string | null
}

/** Что мешает отправить список: ошибки у строк и ошибка списка. */
export const validateFaceValueRows = (rows: IFaceValueRow[]): IFaceValuesValidation => {
  const amounts = rows.map(rowCents)

  const rowErrors = rows.map((row, index): string | null => {
    if (row.id !== undefined) {
      return null
    }

    const cents = amounts[index]

    if (row.price.trim() === '') {
      return 'Укажите сумму номинала'
    }

    if (cents === null) {
      return 'Сумма - числом, например 3000'
    }

    if (cents % 100 !== 0) {
      return 'Номинал - целым числом сом'
    }

    if (cents <= 0) {
      return 'Номинал должен быть больше нуля'
    }

    if (cents > MAX_PRICE_CENTS) {
      return 'Слишком большая сумма'
    }

    return amounts.indexOf(cents) === index ? null : 'Такой номинал уже есть - оставьте одну строку'
  })

  return {
    rowErrors,
    listError: rows.length === 0 ? 'Добавьте хотя бы один номинал' : null,
  }
}

/** Список для API: сохранённые с `id`, новые без. Вызывать после успешной проверки. */
export const toFaceValueInputs = (rows: IFaceValueRow[]): ICertificateFaceValueInput[] =>
  rows.flatMap((row): ICertificateFaceValueInput[] => {
    const cents = rowCents(row)

    if (cents === null) {
      return []
    }

    return [
      row.id === undefined
        ? { faceValueCents: cents, inStock: row.inStock }
        : { id: row.id, faceValueCents: cents, inStock: row.inStock },
    ]
  })
