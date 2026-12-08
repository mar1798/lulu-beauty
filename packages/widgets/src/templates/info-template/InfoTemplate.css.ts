import { globalStyle, style } from '@vanilla-extract/css'
import { border, color, font, min, rem, transition } from '../../styling/lib'
import { media } from '../../styling/lib/media'
import { flexColumn } from '../../styling/mixin'
import { wrapperWidth } from '../../styling/properties.css'
import { vars } from '../../styling/themes/contract.css'

/**
 * Колонка в 680px, как у `LegalTemplate`: справку тоже читают строками.
 * Сужение - через `min` с `wrapperWidth`, чтобы не затереть поля страницы.
 */
export const container = style({
  ...flexColumn(32),
  maxWidth: min(wrapperWidth, rem(680)),
  paddingBlock: vars.space.xxl,
})

export const head = style(flexColumn(8))

/**
 * Сводка «коротко» - мягкая марочная плашка: она первая после заголовка и
 * должна читаться отдельным блоком, а не ещё одним абзацем.
 */
export const facts = style({
  ...flexColumn(0),
  margin: 0,
  padding: vars.space.md,
  backgroundColor: color.surface('soft'),
  borderRadius: vars.radius.xl,
  ...media({
    sm: { paddingInline: vars.space.lg },
  }),
})

/** На телефоне подпись над значением, с `sm` - в две колонки. */
export const fact = style({
  ...flexColumn(2),
  paddingBlock: vars.space.sm,
  selectors: {
    '& + &': { borderTop: border(1, color.border('subtle')) },
  },
  ...media({
    sm: {
      display: 'grid',
      gridTemplateColumns: `${rem(160)} 1fr`,
      columnGap: vars.space.md,
    },
  }),
})

export const factLabel = style({
  font: font('14/22', 600),
  color: color.text('primary'),
})

export const factValue = style({
  margin: 0,
  font: font('14/22'),
  color: color.text('secondary'),
})

export const sections = style(flexColumn(28))

export const section = style(flexColumn(10))

/** Заголовок-якорь не прячется под липкой шапкой при переходе по `#id`. */
export const anchor = style({ scrollMarginTop: rem(96) })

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
      top: rem(9),
      width: rem(4),
      height: rem(4),
      borderRadius: '50%',
      backgroundColor: color.border('strong'),
    },
  },
})

export const footer = style({
  ...flexColumn(8),
  paddingTop: vars.space.lg,
  borderTop: border(1, color.border('subtle')),
})

/**
 * Ссылки в тексте (на бота, на соседнюю справку) - марочные и подчёркнутые:
 * preflight снимает с `<a>` и цвет, и подчёркивание, а ссылка, неотличимая от
 * текста, в справке бесполезна. Кнопки (`Button` со ссылкой) несут свой класс
 * и сюда не попадают - правило только для голых `<a>` без класса.
 */
globalStyle(`${sections} a:not([class]), ${footer} a:not([class])`, {
  color: color.text('brand'),
  textDecoration: 'underline',
  textUnderlineOffset: '0.2em',
  transition: transition('color'),
})

globalStyle(`${sections} a:not([class]):hover, ${footer} a:not([class]):hover`, {
  color: color.text('primary'),
})
