import clsx from 'clsx'
import { type FC } from 'react'
import type { IBasicStyling, IBrandIndexProps } from '../../types'
import { IconChevronRight } from '../../svg/icons'
import { AppLink } from '../../atoms/app-link'
import { pluralize } from '../../utils/plural'
import * as styles from './BrandIndex.css'

/**
 * Оглавление брендов (`/brands`): ссылка на страницу каждого бренда.
 *
 * Родственник `CategoryTiles`, но строка выше: кроме имени в ней русские
 * написания («Б Лаб, Би Лаб») - видимым текстом, потому что по ним бренд и
 * ищут (SEO_PLAN.md, 3.2), - и число товаров. Анимации появления нет
 * намеренно: это справочная страница, её читают, а не листают.
 *
 * Порядок задаёт страница: список приходит уже по алфавиту.
 */
export const BrandIndex: FC<IBrandIndexProps & IBasicStyling> = ({
  brands,
  buildHref,
  className,
}) => (
  <ul className={clsx(styles.container, className)}>
    {brands.map(brand => (
      <li key={brand.slug}>
        <AppLink href={buildHref(brand)} className={styles.item}>
          <span className={styles.text}>
            <span className={styles.name}>{brand.name}</span>
            {brand.altNames.length > 0 && (
              <span className={styles.meta}>{brand.altNames.join(', ')}</span>
            )}
            <span className={styles.meta}>
              {pluralize(brand.productCount, ['товар', 'товара', 'товаров'])}
            </span>
          </span>

          <IconChevronRight className={styles.chevron} />
        </AppLink>
      </li>
    ))}
  </ul>
)
