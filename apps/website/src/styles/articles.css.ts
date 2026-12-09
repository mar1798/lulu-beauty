import { style } from '@vanilla-extract/css'
import { color, font, rem } from 'widgets/styling/lib'
import { flexColumn, flexRow } from 'widgets/styling/mixin'
import { vars } from 'widgets/styling/theme'

/**
 * Страница статьи (`pages/guides/[slug].tsx`).
 *
 * Живёт в приложении, как `brands.css.ts`: раскладку держит `CatalogTemplate`,
 * текст рисует `ArticleBody`, а здесь только колонка вводки и дат и отбивка
 * блоков ссылок под текстом.
 */

/** Даты и вводка над текстом - той же ширины, что текст (`ArticleBody`, 680px). */
export const head = style({
  ...flexColumn(10),
  maxWidth: rem(680),
})

export const dates = style({
  ...flexRow(12),
  flexWrap: 'wrap',
  font: font('13/18'),
  color: color.text('muted'),
})

export const lead = style({
  font: font('17/26', 500),
  color: color.text('primary'),
})

/** Текст статьи, потом ссылки: товары и категории - отдельными секциями. */
export const content = style(flexColumn(40))

export const links = style({
  ...flexColumn(12),
  paddingTop: vars.space.md,
})
