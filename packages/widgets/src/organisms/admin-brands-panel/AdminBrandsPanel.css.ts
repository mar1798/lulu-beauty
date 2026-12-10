import { style } from '@vanilla-extract/css'
import { border, color, font } from '../../styling/lib'
import { media } from '../../styling/lib/media'
import { flexColumn, flexRow, panel, truncate } from '../../styling/mixin'
import { vars } from '../../styling/themes/contract.css'

export const container = style(flexColumn(20))

export const list = style({
  ...flexColumn(4),
  ...panel(),
})

const rowBase = {
  padding: `${vars.space.sm} 0`,
  borderBottom: border(1, color.border('subtle')),
  selectors: {
    '&:last-child': { borderBottom: 'none' },
  },
} as const

/** Строка списка: название и сведения слева, две иконки справа на любой ширине. */
export const row = style({
  ...rowBase,
  ...flexRow(12),
  alignItems: 'center',
  justifyContent: 'space-between',
})

/** Строка в режиме правки или слияния: поля столбцом, кнопки под ними на телефоне. */
export const editRow = style({
  ...rowBase,
  ...flexColumn(12),
  ...media({
    sm: {
      ...flexRow(12),
      alignItems: 'flex-end',
      justifyContent: 'space-between',
    },
  }),
})

/** Четыре поля бренда: на широком экране сеткой два на два. */
export const editFields = style({
  ...flexColumn(12),
  flex: 1,
  minWidth: 0,
  ...media({
    sm: {
      display: 'grid',
      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
      gap: vars.space.md,
      alignItems: 'start',
    },
  }),
})

export const mergeField = style({
  flex: 1,
  minWidth: 0,
})

export const info = style({
  ...flexColumn(2),
  minWidth: 0,
})

export const name = style({
  ...truncate(),
  font: font('15/22', 600),
  color: color.text('primary'),
})

export const meta = style({
  ...truncate(),
  font: font('12/18'),
  color: color.text('muted'),
})

export const rowActions = style({
  ...flexRow(8),
  alignItems: 'center',
  flexShrink: 0,
})
