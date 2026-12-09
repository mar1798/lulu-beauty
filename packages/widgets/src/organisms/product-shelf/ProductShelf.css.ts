import { style } from '@vanilla-extract/css'
import { flexColumn } from '../../styling/mixin'

/** Шапка и сетка - тем же шагом, что секции страницы товара (`ProductTemplate`). */
export const container = style({
  ...flexColumn(24),
})
