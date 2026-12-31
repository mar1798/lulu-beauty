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

/** Строки остаются карточками до `xl`, как у дизайнов и товаров. */
const CARD_UNTIL = 'xl'

export const wrap = style(tableWrap())

export const table = style(tableCardBase(CARD_UNTIL))

export const head = style(tableCardHead(CARD_UNTIL))

export const body = style(tableCardBody(CARD_UNTIL))

export const row = style(tableCardRow(CARD_UNTIL))

/** Восемь колонок рядом с сайдбаром: с обычными полями меню «⋯» уезжает за край. */
const CELL_PADDING = rem(10)

/**
 * Узкие поля ячейки в табличном режиме. Объект, а не отдельный класс: `style([...])`
 * сливает объекты в одно правило, а класс, объявленный раньше, проиграл бы полям из миксина.
 */
const tightCell = media({ [CARD_UNTIL]: { paddingInline: CELL_PADDING } })

export const headCell = style([tableHeadCell(), { paddingInline: CELL_PADDING }])

export const headActionsCell = style([
  tableHeadCell(),
  { textAlign: 'right', paddingInline: CELL_PADDING },
])

export const cell = style([tableCardCell(CARD_UNTIL), tightCell])

export const actionsCell = style([tableCardActionsCell(CARD_UNTIL), tightCell])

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

/** Пометка подарка переносится, а не обрезается: колонка узкая. */
export const giftText = style({
  font: font('14/20'),
  color: color.text('secondary'),
})

/** Название дизайна и имя выдавшего переносятся: с `truncate` длинные распирают колонку. */
export const wrapped = style({
  font: font('12/18'),
  color: color.text('muted'),
  overflowWrap: 'anywhere',
})

/** Заметка «За что» - до 300 символов, читается целиком и переносится. */
export const note = style({
  font: font('12/18'),
  color: color.text('muted'),
  whiteSpace: 'pre-line',
  overflowWrap: 'anywhere',
  ...media({
    [CARD_UNTIL]: { maxWidth: rem(240) },
  }),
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
