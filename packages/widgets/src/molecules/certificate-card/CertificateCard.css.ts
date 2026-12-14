import { style } from '@vanilla-extract/css'
import { color } from '../../styling/lib'
import { flexColumn, flexRow, focusVisibleRing } from '../../styling/mixin'
import { vars } from '../../styling/themes/contract.css'

/** Белый блок с фотографией сверху - тот же язык, что у `ProductCard`. */
export const container = style({
  ...flexColumn(),
  height: '100%',
  padding: vars.space.xs,
  borderRadius: vars.radius.xxl,
  backgroundColor: color.surface('base'),
  boxShadow: vars.shadow.md,
})

export const media = style({
  position: 'relative',
  display: 'block',
  aspectRatio: '4 / 3',
  overflow: 'hidden',
  borderRadius: vars.radius.xl,
})

/** Заглушка без фото: та же, что у карточки товара. */
export const placeholder = style({
  position: 'absolute',
  inset: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  fontSize: vars.space.xxl,
  color: color.text('subtle'),
})

export const body = style({
  ...flexColumn(16),
  flexGrow: 1,
  padding: `${vars.space.md} ${vars.space.xs} ${vars.space.xxs}`,
})

export const title = style([
  {
    color: 'inherit',
    textDecoration: 'none',
    selectors: { '&:hover': { textDecoration: 'underline' } },
  },
  focusVisibleRing(),
])

export const footer = style({
  ...flexRow(12),
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  marginTop: 'auto',
})

/** Круглая «в корзину» - у правого края, как в `ProductCard`, даже когда бейджа «Нет в наличии» нет. */
export const action = style({
  display: 'flex',
  marginLeft: 'auto',
})
