import clsx from 'clsx'
import { type FC } from 'react'
import type { IBasicStyling, ICertificateTeaserProps } from '../../types'
import { IconChevronRight, IconGift } from '../../svg/icons'
import { AppLink } from '../../atoms/app-link'
import * as styles from './CertificateTeaser.css'

/**
 * Плашка «Подарите сертификат» под пагинацией каталога.
 *
 * Ссылка - вся плашка, а не одно слово в ней: это узкая полоса на всю ширину, и
 * попадать пальцем в мелкую цель на телефоне было бы неудобно. «Выбрать ›» справа -
 * не отдельная кнопка, а та же ссылка: две цели в одной строке читались бы как два
 * разных действия. На телефоне от подписи остаётся только шеврон.
 *
 * Тон - светлый брендовый, не `Alert`: это предложение, а не сообщение о
 * состоянии, и `role="status"` с инфо-синим здесь врали бы.
 */
export const CertificateTeaser: FC<ICertificateTeaserProps & IBasicStyling> = ({
  href,
  className,
}) => (
  <AppLink href={href} className={clsx(styles.container, className)}>
    <span className={styles.icon} aria-hidden={true}>
      <IconGift />
    </span>

    <span className={styles.text}>
      <span className={styles.title}>Не знаете, что выбрать?</span>{' '}
      <span className={styles.subtitle}>Подарите сертификат на любую сумму</span>
    </span>

    <span className={styles.cta}>
      <span className={styles.ctaLabel}>Выбрать</span>
      <IconChevronRight className={styles.chevron} />
    </span>
  </AppLink>
)
