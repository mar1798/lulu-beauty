import { style } from '@vanilla-extract/css'
import { border, color, font, rem, transition } from '../../styling/lib'
import { media } from '../../styling/lib/media'
import { flexColumn, flexRow, focusVisibleRing, gridAutoFit } from '../../styling/mixin'
import { vars } from '../../styling/themes/contract.css'

/**
 * Сетка карточек-ссылок: одна колонка на 375px, три-четыре на десктопе.
 * Шире, чем чипы `CategoryTiles`: под именем стоят ещё две строки.
 */
export const container = style({
  ...gridAutoFit(240, 12),
  listStyle: 'none',
})

/** Карточка-ссылка с той же волосяной границей и тем же наведением, что у чипов категорий. */
export const item = style([
  {
    ...flexRow(12),
    alignItems: 'center',
    justifyContent: 'space-between',
    height: '100%',
    minHeight: rem(56),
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
  ...flexColumn(2),
  minWidth: 0,
})

export const name = style({
  font: font('16/22', 600),
  overflowWrap: 'anywhere',
})

export const meta = style({
  font: font('14/20', 400),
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
