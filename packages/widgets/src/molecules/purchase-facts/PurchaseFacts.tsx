import clsx from 'clsx'
import { type FC, useId } from 'react'
import type { IBasicStyling, IPurchaseFactsProps } from '../../types'
import { AppLink } from '../../atoms/app-link'
import { Heading } from '../../atoms/heading'
import * as styles from './PurchaseFacts.css'

/**
 * «Коротко о покупке» на карточке товара: три-четыре строки фактов магазина -
 * доставка, оплата, как заказать, - одинаковые для всех товаров.
 *
 * Отвечает на вопросы, с которыми приходят из поиска по фото («сколько
 * доставка», «это оригинал?»), прямо на странице товара, без перехода в
 * справку. Подпись каждой строки - ссылка на раздел справки, где этот факт
 * расписан полностью; сами формулировки и адреса приходят пропсами с сайта,
 * виджет только раскладывает их.
 *
 * Список определений, как сводка `InfoTemplate`: подпись и значение связаны,
 * и скринридер читает их парой. Ссылки - через `AppLink`, адаптер из
 * `ServicesContext`.
 */
export const PurchaseFacts: FC<IPurchaseFactsProps & IBasicStyling> = ({
  title = 'Коротко о покупке',
  facts,
  className,
}) => {
  const titleId = useId()

  if (facts.length === 0) {
    return null
  }

  return (
    <section className={clsx(styles.container, className)} aria-labelledby={titleId}>
      <Heading level={2} size="xs" id={titleId}>
        {title}
      </Heading>

      <dl className={styles.list}>
        {facts.map(fact => (
          <div key={fact.label} className={styles.fact}>
            <dt className={styles.label}>
              <AppLink {...fact.link} className={styles.link}>
                {fact.label}
              </AppLink>
            </dt>
            <dd className={styles.value}>{fact.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
