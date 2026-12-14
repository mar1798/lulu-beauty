import { style } from '@vanilla-extract/css'
import { color, font, border } from '../../styling/lib'
import { fieldError, flexColumn, flexRow, panel } from '../../styling/mixin'
import { vars } from '../../styling/themes/contract.css'

export const container = style({
  ...flexColumn(16),
  ...panel(),
})

export const title = style({
  font: font('20/28'),
  color: color.text('primary'),
  margin: 0,
})

export const lead = style({
  font: font('14/20'),
  color: color.text('secondary'),
  margin: 0,
})

/** Сцена: картинка и рамки над ней. `cqh` у надписей считается от её высоты. */
export const stage = style({
  position: 'relative',
  width: '100%',
  containerType: 'size',
  overflow: 'hidden',
  borderRadius: vars.radius.lg,
  border: border(1, color.border('subtle')),
  backgroundColor: color.surface('sunken'),
  userSelect: 'none',
})

export const image = style({
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  pointerEvents: 'none',
})

export const box = style({
  position: 'absolute',
  display: 'flex',
  alignItems: 'center',
  boxSizing: 'border-box',
  border: `1px dashed ${color.text('brand')}`,
  backgroundColor: color.surface('base', 0.35),
  cursor: 'grab',
  touchAction: 'none',
  overflow: 'hidden',
  whiteSpace: 'nowrap',
  lineHeight: 1,
  selectors: {
    '&:focus-visible': { outline: `2px solid ${color.border('focus')}`, outlineOffset: 1 },
    '&:active': { cursor: 'grabbing' },
  },
})

export const boxSelected = style({
  borderStyle: 'solid',
  borderWidth: 2,
  backgroundColor: color.surface('base', 0.55),
})

export const boxText = style({
  flex: 1,
  minWidth: 0,
  overflow: 'hidden',
})

/** Угловая ручка изменения размера. */
export const handle = style({
  position: 'absolute',
  right: 0,
  bottom: 0,
  width: 14,
  height: 14,
  backgroundColor: color.text('brand'),
  cursor: 'nwse-resize',
  touchAction: 'none',
  borderTopLeftRadius: 4,
})

export const tag = style({
  position: 'absolute',
  top: 0,
  left: 0,
  padding: '0 4px',
  font: font('12/16'),
  backgroundColor: color.text('brand'),
  color: color.text('inverse'),
  pointerEvents: 'none',
})

export const tabs = style({
  ...flexRow(8),
  flexWrap: 'wrap',
})

export const controls = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
  gap: vars.space.sm,
  alignItems: 'end',
})

export const colorField = style(flexColumn(6))

export const colorLabel = style({
  font: font('14/20'),
  color: color.text('secondary'),
})

export const colorInput = style({
  width: '100%',
  height: 44,
  padding: 2,
  border: border(1, color.border('subtle')),
  borderRadius: vars.radius.md,
  backgroundColor: color.surface('base'),
  cursor: 'pointer',
})

export const actions = style({
  ...flexRow(8),
  flexWrap: 'wrap',
  alignItems: 'center',
})

export const error = style(fieldError())
