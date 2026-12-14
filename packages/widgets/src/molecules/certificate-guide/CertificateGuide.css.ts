import { style } from '@vanilla-extract/css'
import { color, font, rem } from '../../styling/lib'
import { flexColumn, flexRow, gridAutoFit } from '../../styling/mixin'
import { vars } from '../../styling/themes/contract.css'

/** Цель ссылки «Подробнее»: при переходе по `#id` не прячется под липкой шапкой. */
export const container = style({
  ...flexColumn(32),
  marginTop: vars.space.xxl,
  scrollMarginTop: rem(96),
})

/**
 * Разделы - мягкие плашки. Колонок столько, сколько влезает: на телефоне одна,
 * на широком экране «Как приобрести» и «Как воспользоваться» встают рядом.
 */
export const sections = style(gridAutoFit(300, 24))

export const section = style({
  ...flexColumn(12),
  padding: vars.space.lg,
  backgroundColor: color.surface('soft'),
  borderRadius: vars.radius.xl,
})

export const steps = style({
  ...flexColumn(10),
  listStyle: 'none',
})

/** Номер и текст в строку; текст переносится под себя, не под номер. */
export const step = style({
  ...flexRow(12),
  alignItems: 'flex-start',
})

/** Подложка `brand.700`, как у `StepList`: белым по 500 контраст недостаточен. */
export const number = style({
  ...flexRow(),
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
  width: rem(24),
  height: rem(24),
  font: font('13/16', 600, 'display'),
  color: color.text('inverse'),
  backgroundColor: color.brand('700'),
  borderRadius: vars.radius.circle,
})

/** Маркер - свой, псевдоэлементом: `list-style` снят preflight-ом на весь документ. */
export const points = style({
  ...flexColumn(8),
  listStyle: 'none',
})

export const point = style({
  position: 'relative',
  paddingLeft: vars.space.md,
  selectors: {
    '&::before': {
      content: '""',
      position: 'absolute',
      left: 0,
      top: rem(10),
      width: rem(5),
      height: rem(5),
      borderRadius: '50%',
      backgroundColor: color.brand('700'),
    },
  },
})

/** Пожелание и подпись магазина - по центру, отдельным абзацем под разделами. */
export const closing = style({
  ...flexColumn(4),
  alignItems: 'center',
  textAlign: 'center',
})
