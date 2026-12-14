import { style } from '@vanilla-extract/css'
import { color } from '../../styling/lib/color'
import { font } from '../../styling/lib/font'
import { media } from '../../styling/lib/media'
import { flexColumn, flexRow } from '../../styling/mixin'
import { vars } from '../../styling/themes/contract.css'

/** Раскладка та же, что у `ProductDetails`: от `md` галерея и текст в два столбца. */
export const container = style({
  ...flexColumn(32),
  ...media({
    md: {
      display: 'grid',
      gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 3fr)',
      gap: vars.space.xxl,
      alignItems: 'start',
    },
  }),
})

export const info = style(flexColumn(16))

export const priceRow = style({
  ...flexRow(12),
  alignItems: 'center',
  flexWrap: 'wrap',
})

/** Описание с переносами строк, как у товара: в нём они осмысленные. */
export const description = style({
  whiteSpace: 'pre-line',
})

/** То же из редактора: кегль и цвет как у простого текста выше. */
export const descriptionRich = style({
  font: font('16/24'),
  color: color.text('secondary'),
})

/** Кнопка слотом: на телефоне во всю ширину, на десктопе по содержимому. */
export const action = style({
  ...flexRow(12),
  alignItems: 'center',
  marginTop: vars.space.xs,
})

export const note = style({
  marginTop: vars.space.xs,
})
