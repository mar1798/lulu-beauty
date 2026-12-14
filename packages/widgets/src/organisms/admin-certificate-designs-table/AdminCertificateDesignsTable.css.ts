import { style } from '@vanilla-extract/css'
import { color, font, media, rem, transition } from '../../styling/lib'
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
import { vars } from '../../styling/themes/contract.css'

/** Строки остаются карточками до `xl`, как у товаров: рядом с сайдбаром админки таблице тесно. */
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

/** Архивная строка приглушена цветом названия, а не прозрачностью (она роняет контраст текста). */
export const archivedRow = style({})

export const design = style({
  ...flexRow(12),
  alignItems: 'center',
  minWidth: 0,
  width: '100%',
  ...media({
    [CARD_UNTIL]: { minWidth: rem(240), maxWidth: rem(340), width: 'auto' },
  }),
})

export const thumb = style({
  position: 'relative',
  flexShrink: 0,
  width: rem(48),
  height: rem(48),
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  overflow: 'hidden',
  borderRadius: vars.radius.md,
  color: color.text('subtle'),
  selectors: {
    [`${archivedRow} &`]: { opacity: 0.5 },
  },
})

export const thumbIcon = style({
  fontSize: rem(20),
})

export const thumbImage = style({
  objectFit: 'contain',
})

export const text = style({
  ...flexColumn(2),
  minWidth: 0,
})

export const name = style([
  {
    ...truncate(),
    font: font('14/20', 600),
    color: color.text('primary'),
    textDecoration: 'none',
    transition: transition('color'),
    selectors: {
      '&:hover': { color: color.text('brand') },
      [`${archivedRow} &`]: { color: color.text('muted') },
    },
  },
  focusVisibleRing(),
])

export const slug = style({
  ...truncate(),
  font: font('12/18'),
  color: color.text('muted'),
})

export const faceValues = style({
  font: font('14/20'),
  color: color.text('secondary'),
  textAlign: 'right',
  ...media({
    [CARD_UNTIL]: { textAlign: 'left' },
  }),
})

export const statuses = style({
  ...flexRow(8),
  flexWrap: 'wrap',
  justifyContent: 'flex-end',
  ...media({
    [CARD_UNTIL]: { justifyContent: 'flex-start' },
  }),
})
