import { style } from '@vanilla-extract/css'
import { border, color, font } from '../../styling/lib'
import { media } from '../../styling/lib/media'
import { flexColumn, flexRow, panel, truncate } from '../../styling/mixin'
import { vars } from '../../styling/themes/contract.css'

export const container = style(flexColumn(20))

/** Список статей - та же панель со строками, что у справочника брендов. */
export const list = style({
  ...flexColumn(4),
  ...panel(),
})

/** Строка: заголовок и сведения слева, статус и две иконки справа. */
export const row = style({
  ...flexColumn(8),
  padding: `${vars.space.sm} 0`,
  borderBottom: border(1, color.border('subtle')),
  selectors: {
    '&:last-child': { borderBottom: 'none' },
  },
  ...media({
    sm: {
      ...flexRow(12),
      alignItems: 'center',
      justifyContent: 'space-between',
    },
  }),
})

export const info = style({
  ...flexColumn(2),
  flex: 1,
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

export const formHead = style({
  ...flexRow(12),
  alignItems: 'center',
  justifyContent: 'space-between',
})

/** Группа полей формы - панель, как секции формы акции. */
export const section = style({
  ...flexColumn(12),
  ...panel(),
})

export const links = style(flexColumn(12))

/** Выбранные товары и категории: нумерованный порядок, без маркеров. */
export const linkList = style({
  ...flexColumn(0),
  listStyle: 'none',
})

export const linkRow = style({
  ...flexRow(12),
  alignItems: 'center',
  padding: `${vars.space.xs} 0`,
  borderBottom: border(1, color.border('subtle')),
  selectors: {
    '&:last-child': { borderBottom: 'none' },
  },
})

export const actions = style({
  ...flexRow(12),
  alignItems: 'center',
  flexWrap: 'wrap',
})
