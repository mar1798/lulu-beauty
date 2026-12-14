import { style } from '@vanilla-extract/css'
import { color, font, media, transition } from '../../styling/lib'
import { flexColumn, flexRow, focusVisibleRing, truncate } from '../../styling/mixin'
import {
  tableCardActionsCell,
  tableCardBase,
  tableCardBody,
  tableCardCell,
  tableCardHead,
  tableCardRow,
  tableHeadCell,
  tableWrap,
} from '../../styling/mixin/table'

/** Строки остаются карточками до `xl`, как у дизайнов и товаров. */
const CARD_UNTIL = 'xl'

export const wrap = style(tableWrap())

export const table = style(tableCardBase(CARD_UNTIL))

export const head = style(tableCardHead(CARD_UNTIL))

export const body = style(tableCardBody(CARD_UNTIL))

export const row = style(tableCardRow(CARD_UNTIL))

export const headCell = style(tableHeadCell())

export const headActionsCell = style([tableHeadCell(), { textAlign: 'right' }])

export const cell = style(tableCardCell(CARD_UNTIL))

export const actionsCell = style(tableCardActionsCell(CARD_UNTIL))

/** Неактивная строка приглушена цветом кода, а не прозрачностью (она роняет контраст текста). */
export const inactiveRow = style({})

export const codeRow = style({
  ...flexRow(4),
  alignItems: 'center',
  minWidth: 0,
})

export const code = style({
  ...truncate(),
  font: font('14/20', 600),
  // Код читают и вводят глазами: моноширинные символы не путают «0» и «O».
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  letterSpacing: '0.06em',
  color: color.text('primary'),
  userSelect: 'all',
  selectors: {
    [`${inactiveRow} &`]: { color: color.text('muted') },
  },
})

export const text = style({
  ...flexColumn(2),
  minWidth: 0,
})

export const primary = style({
  ...truncate(),
  font: font('14/20', 500),
  color: color.text('primary'),
})

export const secondary = style({
  ...truncate(),
  font: font('12/18'),
  color: color.text('muted'),
})

export const amount = style({
  font: font('14/20'),
  color: color.text('secondary'),
  textAlign: 'right',
  whiteSpace: 'nowrap',
  ...media({
    [CARD_UNTIL]: { textAlign: 'left' },
  }),
})

export const orderLink = style([
  {
    font: font('14/20'),
    color: color.text('secondary'),
    textDecoration: 'none',
    transition: transition('color'),
    selectors: {
      '&:hover': { color: color.text('brand') },
    },
  },
  focusVisibleRing(),
])

export const statuses = style({
  ...flexRow(8),
  flexWrap: 'wrap',
  justifyContent: 'flex-end',
  ...media({
    [CARD_UNTIL]: { justifyContent: 'flex-start' },
  }),
})
