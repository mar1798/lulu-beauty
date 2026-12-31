import { style } from '@vanilla-extract/css'
import { media } from '../../styling/lib'
import { flexColumn } from '../../styling/mixin'
import { vars } from '../../styling/themes/contract.css'

/** Собственных размеров у окна нет - их задаёт `Modal size="md"`. */
export const container = style({})

export const body = style(flexColumn(16))

/**
 * Дизайн и номинал - рядом начиная с планшета. Колонки `minmax(0, 1fr)`: у `1fr`
 * нижняя граница - ширина содержимого, и длинное название вылезало бы за окно.
 */
export const pair = style({
  ...flexColumn(16),
  ...media({
    sm: {
      display: 'grid',
      gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
      gap: vars.space.md,
      alignItems: 'start',
    },
  }),
})
