/**
 * Штрихкод варианта (GTIN: EAN-13, EAN-8, UPC-A, GTIN-14) — то же правило, что
 * у бэкенда (`app/catalog/gtin.py`): только цифры, длина 8, 12, 13 или 14,
 * контрольная цифра по GS1. Форма проверяет здесь, чтобы показать ошибку у
 * своей строки; последнее слово всё равно за сервером (`gtin_invalid`).
 */

const GTIN_LENGTHS = [8, 12, 13, 14]

/** Чем прайс разделяет группы цифр — пробелы и дефисы, их выбрасываем. */
const SEPARATORS = /[\s-]/g

/** Контрольная цифра GS1 для всех цифр, кроме последней: веса 3 и 1 справа налево. */
export const gs1CheckDigit = (body: string): number => {
  let total = 0

  for (let index = 0; index < body.length; index += 1) {
    const digit = Number(body[body.length - 1 - index])

    total += digit * (index % 2 === 0 ? 3 : 1)
  }

  return (10 - (total % 10)) % 10
}

/** Почему штрихкод не подошёл — у формы на каждую причину свой текст. */
export type GtinProblem = 'format' | 'checkDigit'

export interface IGtinParsed {
  /** Цифры без разделителей; `null` — поле пустое. */
  gtin: string | null
  problem: GtinProblem | null
}

/** Разбор набранного: «4006 3813 33931» → `4006381333931`, пустое → `null`. */
export const parseGtin = (raw: string): IGtinParsed => {
  const text = raw.replace(SEPARATORS, '')

  if (text === '') {
    return { gtin: null, problem: null }
  }

  if (!/^\d+$/.test(text) || !GTIN_LENGTHS.includes(text.length)) {
    return { gtin: text, problem: 'format' }
  }

  return gs1CheckDigit(text.slice(0, -1)) === Number(text[text.length - 1])
    ? { gtin: text, problem: null }
    : { gtin: text, problem: 'checkDigit' }
}

/**
 * Ключ сравнения: GTIN-14 с нулями слева. UPC-A `036000291452` и EAN-13
 * `0036000291452` — один и тот же товар; так же сравнивает бэкенд (`gtin_key`).
 */
export const gtinKey = (gtin: string): string => gtin.padStart(14, '0')

/**
 * Свойство schema.org под длину штрихкода: `gtin13` для EAN-13 и так далее.
 * Длины, которой нет в списке, у сохранённого штрихкода не бывает — на такой
 * случай общее `gtin`, которое Google тоже принимает.
 */
export const gtinProperty = (gtin: string): string =>
  GTIN_LENGTHS.includes(gtin.length) ? `gtin${gtin.length}` : 'gtin'
