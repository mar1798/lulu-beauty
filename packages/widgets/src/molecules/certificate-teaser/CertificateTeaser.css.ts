import { style } from '@vanilla-extract/css'
import { border, color, font, rem } from '../../styling/lib'
import { media } from '../../styling/lib/media'
import { flexRow, focusVisibleRing } from '../../styling/mixin'
import { vars } from '../../styling/themes/contract.css'

/**
 * Полоса: иконка, текст, «Выбрать ›». Текст сжимается и переносится первым,
 * иконка и подпись справа - нет. Mobile first: на телефоне две строки текста одна
 * под другой и один шеврон без «Выбрать» - на 360px подпись отнимала у текста
 * ширину, и он рассыпался на пять строк. С `md` - строки в одну, подпись возвращается.
 */
export const container = style([
  {
    ...flexRow(12),
    alignItems: 'center',
    padding: `${vars.space.sm} ${vars.space.md}`,
    border: border(1, color.brand('100')),
    borderRadius: vars.radius.xl,
    backgroundColor: color.brand('50'),
    color: color.text('primary'),
    textDecoration: 'none',
    transition: 'background-color 150ms ease-out, border-color 150ms ease-out',
    selectors: {
      '&:hover': {
        backgroundColor: color.brand('100'),
        borderColor: color.brand('300'),
      },
    },
    '@media': {
      '(prefers-reduced-motion: reduce)': { transition: 'none' },
    },
  },
  focusVisibleRing(),
])

export const icon = style({
  display: 'flex',
  flexShrink: 0,
  alignItems: 'center',
  justifyContent: 'center',
  width: rem(40),
  height: rem(40),
  borderRadius: '50%',
  fontSize: rem(22),
  color: color.brand('600'),
  backgroundColor: color.surface('base'),
})

export const text = style({
  flex: '1 1 auto',
  minWidth: 0,
  font: font('14/20'),
})

export const title = style({
  fontWeight: 600,
})

export const subtitle = style({
  display: 'block',
  color: color.text('secondary'),
  ...media({
    md: { display: 'inline' },
  }),
})

export const cta = style({
  display: 'inline-flex',
  flexShrink: 0,
  alignItems: 'center',
  gap: rem(2),
  font: font('14/20', 600),
  color: color.text('brand'),
  whiteSpace: 'nowrap',
})

export const ctaLabel = style({
  display: 'none',
  ...media({
    md: { display: 'inline' },
  }),
})

export const chevron = style({
  fontSize: rem(20),
  ...media({
    md: { fontSize: rem(18) },
  }),
})
