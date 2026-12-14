import clsx from 'clsx'
import { type FC } from 'react'
import type { IBasicStyling, IPriceProps } from '../../types'
import { DEFAULT_CURRENCY, formatPrice } from '../../utils/money'
import * as styles from './Price.css'

/**
 * Цена. Бэкенд хранит и отдаёт копейки (`priceCents`), а показывать нужно
 * `1 250 сом` — с русской группировкой разрядов.
 *
 * `Intl.NumberFormat` со `style: 'currency'` здесь не годится: для KGS он
 * даёт «1 250,00 KGS», а магазин говорит «сом». Поэтому число форматируется
 * как обычное, а единица подписывается отдельно.
 */

export { DEFAULT_CURRENCY, formatAmount, formatPrice } from '../../utils/money'

export const Price: FC<IPriceProps & IBasicStyling> = ({
  priceCents,
  currency = DEFAULT_CURRENCY,
  size = 'md',
  isFrom = false,
  className,
}) => (
  <span className={clsx(styles.container, styles.size[size], className)}>
    {/*
      «от» отдельным элементом, а не частью строки цены: оно относится к
      товару, а не к числу, и `formatPrice` используется ещё и там, где
      цена одна, — в корзине и в заявке.
    */}
    {isFrom && <span className={styles.from}>от </span>}
    <span className={styles.amount}>{formatPrice(priceCents, currency)}</span>
  </span>
)
