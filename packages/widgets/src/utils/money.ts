/**
 * Форматирование денег без стилей: нужно и там, где `Price` (а с ним vanilla-extract)
 * не подключить, - в `formatVariant` и в тестах сайта.
 */

const CENTS_IN_UNIT = 100
const FRACTION_DIGITS = 2

export const DEFAULT_CURRENCY = 'сом'

/**
 * Только число — «1 250» — для таблиц, где валюта одна на колонку и стоит в
 * её заголовке или итоге, а не в каждой ячейке.
 */
export const formatAmount = (priceCents: number): string => {
  const units = priceCents / CENTS_IN_UNIT
  const hasFraction = priceCents % CENTS_IN_UNIT !== 0

  return new Intl.NumberFormat('ru-RU', {
    minimumFractionDigits: hasFraction ? FRACTION_DIGITS : 0,
    maximumFractionDigits: FRACTION_DIGITS,
  }).format(units)
}

export const formatPrice = (priceCents: number, currency: string = DEFAULT_CURRENCY): string =>
  `${formatAmount(priceCents)} ${currency}`
