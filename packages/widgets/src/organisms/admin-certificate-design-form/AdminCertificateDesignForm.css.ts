import { style } from '@vanilla-extract/css'
import { media } from '../../styling/lib/media'
import { flexColumn, flexRow, panel } from '../../styling/mixin'
import { color } from '../../styling/lib'
import { vars } from '../../styling/themes/contract.css'

export const container = style({
  ...flexColumn(20),
  ...media({
    lg: {
      display: 'grid',
      gridTemplateColumns: 'minmax(0, 3fr) minmax(0, 2fr)',
      gap: vars.space.lg,
      alignItems: 'start',
    },
  }),
})

export const form = style({
  ...flexColumn(16),
  ...panel(),
})

export const formActions = style({
  ...flexRow(8),
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  paddingTop: vars.space.xs,
})

/** Панель фото над формой на телефоне, в правой колонке с `lg` - как у карточки товара. */
export const mediaPanel = style({
  order: -1,
  ...media({
    lg: { order: 0 },
  }),
})

/** Набор полей без рамки и отступов: нужен только ради `disabled` на всех сразу. */
export const fields = style({
  ...flexColumn(16),
  border: 'none',
  margin: 0,
  padding: 0,
  minWidth: 0,
})

export const readOnlyGallery = style({
  ...flexColumn(12),
  ...panel(),
})

export const readOnlyEmpty = style({
  margin: 0,
  color: color.text('muted'),
})

export const readOnlyList = style({
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))',
  gap: vars.space.sm,
})

export const readOnlyItem = style({
  position: 'relative',
  aspectRatio: '1 / 1',
  overflow: 'hidden',
  borderRadius: vars.radius.md,
})

export const readOnlyImage = style({
  objectFit: 'cover',
})
