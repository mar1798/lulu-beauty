import { style } from '@vanilla-extract/css'
import { border, color, font, rem, transition } from '../../styling/lib'
import { media } from '../../styling/lib/media'
import { flexColumn } from '../../styling/mixin'
import { vars } from '../../styling/themes/contract.css'

/**
 * Мягкая плашка, как сводка на справочных страницах (`InfoTemplate`): блок
 * должен читаться отдельной справкой, а не продолжением описания товара.
 */
export const container = style({
  ...flexColumn(8),
  padding: vars.space.md,
  backgroundColor: color.surface('soft'),
  borderRadius: vars.radius.xl,
  ...media({
    sm: { paddingInline: vars.space.lg },
  }),
})

export const list = style({
  ...flexColumn(0),
  margin: 0,
})

/**
 * Подпись и значение в две колонки уже на телефоне: подписи короткие
 * («Доставка», «Как заказать»), и строка над строкой удвоила бы высоту
 * блока - а он стоит на карточке, где каждая строка отодвигает остальное.
 */
export const fact = style({
  display: 'grid',
  gridTemplateColumns: `${rem(104)} minmax(0, 1fr)`,
  columnGap: vars.space.sm,
  paddingBlock: vars.space.xs,
  selectors: {
    '& + &': { borderTop: border(1, color.border('subtle')) },
  },
  ...media({
    sm: { gridTemplateColumns: `${rem(128)} minmax(0, 1fr)`, columnGap: vars.space.md },
  }),
})

export const label = style({
  font: font('14/20', 600),
})

/**
 * Подпись - ссылка на справку: марочная и подчёркнутая, иначе её не отличить
 * от простого текста (preflight снимает с `<a>` и цвет, и подчёркивание).
 */
export const link = style({
  color: color.text('brand'),
  textDecoration: 'underline',
  textUnderlineOffset: '0.2em',
  transition: transition('color'),
  selectors: {
    '&:hover': { color: color.text('primary') },
  },
})

export const value = style({
  margin: 0,
  font: font('14/20'),
  color: color.text('secondary'),
})
