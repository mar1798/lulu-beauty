import { style } from '@vanilla-extract/css'
import { color, rem } from '../../styling/lib'
import { flexColumn } from '../../styling/mixin'
import { vars } from '../../styling/themes/contract.css'

/** Колонка в 680px, как у справочных страниц (`InfoTemplate`): текст читают строками. */
export const container = style({
  ...flexColumn(14),
  maxWidth: rem(680),
})

/** Подзаголовок отбивается от предыдущего абзаца сильнее, чем абзацы друг от друга. */
export const heading = style({
  marginTop: vars.space.md,
})

/** Маркер - свой, псевдоэлементом: `list-style` снят preflight-ом на весь документ. */
export const list = style({
  ...flexColumn(6),
  paddingLeft: vars.space.md,
})

export const listItem = style({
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
      backgroundColor: color.brand('400'),
    },
  },
})
