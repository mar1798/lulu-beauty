import { style } from '@vanilla-extract/css'
import { border, color, font, rem, transition } from '../../styling/lib'
import { media } from '../../styling/lib/media'
import { flexColumn, flexRow, focusVisibleRing } from '../../styling/mixin'
import { vars } from '../../styling/themes/contract.css'

/** Одна колонка во всю ширину чтения: у статьи вводка, а не одно имя, как у бренда. */
export const container = style({
  ...flexColumn(12),
  maxWidth: rem(760),
  listStyle: 'none',
})

/** Карточка-ссылка - та же волосяная граница и то же наведение, что у `BrandIndex`. */
export const item = style([
  {
    ...flexRow(12),
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: vars.space.md,
    border: border(1, color.border('subtle')),
    borderRadius: vars.radius.md,
    textDecoration: 'none',
    color: color.text('primary'),
    backgroundColor: color.surface('base'),
    transition: transition('background-color', 'border-color'),
    ...media({
      hoverAnimatable: {
        selectors: {
          '&:hover': {
            backgroundColor: color.brand('50'),
            borderColor: color.brand('200'),
          },
        },
      },
    }),
  },
  focusVisibleRing(),
])

export const text = style({
  ...flexColumn(4),
  minWidth: 0,
})

export const title = style({
  font: font('18/24', 600),
  overflowWrap: 'anywhere',
})

export const date = style({
  font: font('13/18', 400),
  color: color.text('muted'),
})

export const lead = style({
  font: font('15/22', 400),
  color: color.text('secondary'),
  overflowWrap: 'anywhere',
})

export const chevron = style({
  flexShrink: 0,
  fontSize: rem(16),
  color: color.text('brand'),
  transition: transition('transform'),
  ...media({
    hoverAnimatable: {
      selectors: {
        [`${item}:hover &`]: { transform: 'translateX(4px)' },
      },
    },
  }),
})
