import { style } from '@vanilla-extract/css'
import { border, color, rem, transition } from '../../styling/lib'
import { flexColumn, flexRow, focusVisibleRing } from '../../styling/mixin'
import { vars } from '../../styling/themes/contract.css'

export const container = style(flexColumn(8))

export const options = style({
  ...flexRow(8),
  flexWrap: 'wrap',
})

export const option = style([
  {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: rem(44),
    // Отступы вдвое меньше обычного: три суммы до пяти знаков помещаются в одну строку карточки.
    padding: `${rem(4)} ${rem(12)}`,
    color: color.text('primary'),
    backgroundColor: color.surface('base'),
    border: border(1, color.border('subtle')),
    borderRadius: vars.radius.pill,
    boxShadow: vars.shadow.sm,
    cursor: 'pointer',
    transition: transition('background-color', 'color', 'border-color'),
    selectors: {
      '&:hover:not(:disabled)': { borderColor: color.border('strong') },
      '&[aria-checked="true"]': {
        backgroundColor: color.brand('600'),
        borderColor: color.brand('600'),
        color: color.text('inverse'),
      },
      '&:disabled': {
        color: color.text('muted'),
        textDecoration: 'line-through',
        boxShadow: 'none',
        cursor: 'not-allowed',
      },
    },
  },
  focusVisibleRing(),
])

/** Цвет у подписи - от кнопки, иначе `Text` красит её тёмной и на выбранной. */
export const optionLabel = style({ color: 'inherit' })
