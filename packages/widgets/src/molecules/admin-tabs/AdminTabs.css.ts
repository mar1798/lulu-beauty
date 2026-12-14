import { style } from '@vanilla-extract/css'
import { color, font, rem, transition } from '../../styling/lib'
import { flexRow, focusVisibleRing } from '../../styling/mixin'
import { vars } from '../../styling/themes/contract.css'

export const container = style({
  ...flexRow(8),
  flexWrap: 'wrap',
  borderBottom: `${rem(1)} solid ${color.border('subtle')}`,
  paddingBottom: vars.space.xs,
})

export const tab = style([
  {
    font: font('15/22', 500),
    color: color.text('secondary'),
    textDecoration: 'none',
    padding: `${rem(8)} ${vars.space.sm}`,
    borderRadius: vars.radius.pill,
    whiteSpace: 'nowrap',
    transition: transition('color', 'background-color'),
    selectors: {
      '&:hover': { color: color.text('primary'), backgroundColor: color.surface('muted') },
      /* Марочный 700: на розовой подложке 600 не добирает до WCAG AA (как в навигации админки). */
      '&[aria-current="page"]': {
        color: color.brand('700'),
        backgroundColor: color.surface('soft'),
      },
    },
  },
  focusVisibleRing(),
])
