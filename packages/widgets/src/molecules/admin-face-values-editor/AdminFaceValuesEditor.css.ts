import { style } from '@vanilla-extract/css'
import { border, color, font } from '../../styling/lib'
import { media } from '../../styling/lib/media'
import { flexColumn, flexRow } from '../../styling/mixin'
import { vars } from '../../styling/themes/contract.css'

/** `fieldset` без рамки: группировка нужна скринридеру, а не глазу. */
export const container = style({
  ...flexColumn(12),
  margin: 0,
  padding: 0,
  border: 'none',
})

export const legend = style({
  padding: 0,
  font: font('16/24', 600),
  color: color.text('primary'),
})

/** Строка номинала: сумма (поле или текст) слева, наличие и «убрать» справа. */
export const row = style({
  ...flexColumn(8),
  selectors: {
    '& + &': {
      paddingTop: vars.space.md,
      borderTop: border(1, color.border('subtle')),
    },
  },
  ...media({
    sm: {
      display: 'grid',
      gridTemplateColumns: 'minmax(0, 1fr) auto',
      gap: vars.space.md,
      alignItems: 'start',
    },
  }),
})

/** Сохранённая сумма: текстом, у неё нет поля - её не изменить. */
export const amount = style({
  ...flexColumn(2),
  font: font('16/24', 600),
  color: color.text('primary'),
  paddingTop: vars.space.xs,
})

export const amountNote = style({
  font: font('12/18'),
  fontWeight: 400,
  color: color.text('muted'),
})

export const controls = style({
  ...flexRow(12),
  alignItems: 'center',
  justifyContent: 'space-between',
  ...media({
    sm: { justifyContent: 'flex-end', paddingTop: vars.space.xs },
  }),
})
