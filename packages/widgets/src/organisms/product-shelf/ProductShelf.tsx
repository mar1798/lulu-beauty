import clsx from 'clsx'
import { type FC } from 'react'
import type { IBasicStyling, IProductShelfProps } from '../../types'
import { Button } from '../../atoms/button'
import { SectionHeading } from '../../molecules/section-heading'
import { ProductGrid } from '../product-grid'
import * as styles from './ProductShelf.css'

/**
 * Полка под карточкой товара: «Другие товары {Бренд}», «Похожие товары».
 *
 * Своей карточки у полки нет - это та же сетка каталога (`ProductGrid`) с
 * шапкой секции (`SectionHeading`), чтобы товар на полке выглядел и вёл себя
 * ровно как в каталоге. Пустая полка не рендерится вовсе: заголовок над
 * пустотой - обещание, которого страница не держит.
 *
 * Без лесенки появления и без приоритета фото: полка всегда ниже первого
 * экрана, а её состав приходит с сервера целиком.
 */
export const ProductShelf: FC<IProductShelfProps & IBasicStyling> = ({
  title,
  link,
  products,
  buildHref,
  categoryNames,
  renderAction,
  renderMediaAction,
  className,
}) => {
  if (products.length === 0) {
    return null
  }

  return (
    <section className={clsx(styles.container, className)} aria-label={title}>
      <SectionHeading
        title={title}
        action={
          link === undefined ? undefined : (
            <Button link={{ href: link.href }} variant="secondary" size="sm">
              {link.label}
            </Button>
          )
        }
      />

      <ProductGrid
        products={products}
        buildHref={buildHref}
        categoryNames={categoryNames}
        renderAction={renderAction}
        renderMediaAction={renderMediaAction}
      />
    </section>
  )
}
