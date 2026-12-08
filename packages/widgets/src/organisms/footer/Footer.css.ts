import { globalStyle, style } from '@vanilla-extract/css'
import { border, color, font, transition } from '../../styling/lib'
import { media } from '../../styling/lib/media'
import { flexColumn, flexRow, focusVisibleRing, gridAutoFit } from '../../styling/mixin'
import { vars } from '../../styling/themes/contract.css'

/**
 * Тёмная полоса в основании страницы — часть схемы: холст остаётся светлым,
 * а подвал закрывает его сплошным чернильным блоком без рамки сверху.
 */
export const container = style({
  position: 'relative',
  marginTop: 'auto',
  backgroundColor: color.background('inverse'),
})

export const inner = style({
  ...flexColumn(32),
  position: 'relative',
  paddingBlock: vars.space.xxxl,
})

export const columns = style(gridAutoFit(200, 24))

export const column = style(flexColumn(10))

export const title = style({
  font: font('14/20', 600),
  color: color.text('inverse'),
  textTransform: 'uppercase',
  letterSpacing: vars.tracking.wide,
})

/** На тёмном ссылки ведёт нейтральный 400, а наведение — пастельная марка. */
export const link = style([
  {
    ...flexRow(8),
    alignItems: 'center',
    /* Ссылка с иконкой — строка, а не блок: подчёркивать пустоту справа незачем. */
    alignSelf: 'flex-start',
    font: font('14/22'),
    color: color.neutral('400'),
    textDecoration: 'none',
    transition: transition('color'),
    selectors: {
      '&:hover': { color: color.brand('300') },
    },
  },
  focusVisibleRing(color.brand('300')),
])

/** Знак наследует кегль ссылки — так же, как в кнопке. */
export const icon = style({
  display: 'inline-flex',
  fontSize: '1.15em',
  flexShrink: 0,
})

export const bottom = style({
  ...flexColumn(8),
  paddingTop: vars.space.lg,
  borderTop: border(1, color.border('inverse')),
  ...media({
    md: {
      ...flexRow(16),
      alignItems: 'center',
      justifyContent: 'space-between',
    },
  }),
})

export const note = style({
  font: font('12/20'),
  color: color.neutral('400'),
})

/** Ссылка внутри служебной строки («Доставка - …» ведёт на `/delivery`): подчёркнута, наведение - марка. */
globalStyle(`${note} a`, {
  textDecoration: 'underline',
  textUnderlineOffset: '0.2em',
  transition: transition('color'),
})

globalStyle(`${note} a:hover`, {
  color: color.brand('300'),
})

/**
 * Слот сезонного декора: абсолютный слой на весь подвал, под содержимым (`inner` стоит
 * позже и `relative`), без кликов. `overflow: hidden` - чтобы рисунок у края не давал
 * горизонтальной прокрутки. Пустой (вне сезона декор отдаёт `null`) скрыт.
 */
export const decor = style({
  position: 'absolute',
  inset: 0,
  overflow: 'hidden',
  pointerEvents: 'none',
  selectors: {
    '&:empty': { display: 'none' },
  },
})
