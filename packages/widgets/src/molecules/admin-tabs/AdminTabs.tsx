import clsx from 'clsx'
import { type FC } from 'react'
import type { IAdminTabsProps, IBasicStyling } from '../../types'
import { AppLink } from '../../atoms/app-link'
import * as styles from './AdminTabs.css'

/**
 * Вкладки раздела админки. Каждая вкладка - своя страница, поэтому это
 * навигация ссылками (`aria-current="page"` у текущей), а не ARIA-`tablist`:
 * переключение меняет адрес, а не прячет панель на той же странице.
 */
export const AdminTabs: FC<IAdminTabsProps & IBasicStyling> = ({
  items,
  currentHref,
  label,
  className,
}) => (
  <nav className={clsx(styles.container, className)} aria-label={label}>
    {items.map(item => (
      <AppLink
        key={item.link.href}
        {...item.link}
        className={styles.tab}
        aria-current={item.link.href === currentHref ? 'page' : undefined}
      >
        {item.label}
      </AppLink>
    ))}
  </nav>
)
