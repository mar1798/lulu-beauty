import { globalStyle, style } from '@vanilla-extract/css'
import { color } from '../../styling/lib/color'
import { font } from '../../styling/lib/font'
import { rem } from '../../styling/lib/rem'
import { media } from '../../styling/lib/media'
import { flexColumn, flexRow, focusVisibleRing } from '../../styling/mixin'
import { vars } from '../../styling/themes/contract.css'

/**
 * От `md` галерея и описание встают в два столбца. Раньше они делили ширину
 * поровну — картинка выходила огромной; галерея сужена вдвое (с 1fr до 3fr
 * у соседней колонки — то есть с 50% примерно до 25% ширины), а планшет
 * специально не отделён от десктопа: с `md` до бесконечности — одна и та
 * же пропорция.
 */
export const container = style({
  ...flexColumn(32),
  ...media({
    md: {
      display: 'grid',
      gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 3fr)',
      gap: vars.space.xxl,
      alignItems: 'start',
    },
  }),
})

export const info = style(flexColumn(16))

export const tags = style({
  ...flexRow(6),
  flexWrap: 'wrap',
})

/**
 * Метка бренда или категории ссылкой на их страницу: выглядит той же меткой,
 * подчёркивание появляется только при наведении - иначе строка меток пестрила бы.
 */
export const tagLink = style([
  {
    display: 'inline-flex',
    borderRadius: vars.radius.pill,
    textDecoration: 'none',
    color: 'inherit',
    ...media({
      hoverAnimatable: {
        selectors: { '&:hover': { textDecoration: 'underline' } },
      },
    }),
  },
  focusVisibleRing(),
])

/**
 * Русские написания под заголовком. Прижаты к нему (половина обычного шага
 * колонки): это подпись к названию, а не отдельный блок карточки.
 */
export const altNames = style({
  marginTop: rem(-8),
})

export const priceRow = style({
  ...flexRow(12),
  alignItems: 'center',
  flexWrap: 'wrap',
})

/**
 * Переключатель объёма стоит между ценой и описанием: выбор меняет цену прямо
 * над собой, и связь между ними должна быть видна без прокрутки. Отступ сверху
 * чуть больше колоночного — ряд кнопок иначе слипается со строкой цены.
 */
export const variants = style({
  marginTop: vars.space.xs,
})

export const description = style({
  whiteSpace: 'pre-line',
})

/**
 * То же описание из редактора: кегль и цвет — как у простого текста выше
 * (`Text` md, `secondary`), чтобы товар с оформлением и без читались одной
 * страницей. Остальное — `richTextContent` внутри `RichText`.
 */
export const descriptionRich = style({
  font: font('16/24'),
  color: color.text('secondary'),
})

/**
 * Строка действий: подписанная «в корзину» во всю оставшуюся ширину и круглое
 * сердце рядом.
 *
 * Сердце — иконкой, а не второй подписанной кнопкой: подписи делили строку
 * пополам, и на узком экране ужимались обе, хотя действия не равны. Главное
 * обязано читаться словами, второе опознаётся сердцем — тем же, что в углу
 * карточки каталога.
 *
 * Переноса нет: сердце фиксированной ширины, а кнопка занимает остаток, так
 * что вдвоём они помещаются в строку и на 320px.
 */
export const action = style({
  /*
    Зазор у строки нулевой, а промежутки розданы самим слотам отступами.
    Общий `gap` держал бы 8px и вокруг свёрнутого количества — то есть
    строка дёргалась бы на эти 8px в конце анимации, когда пустой слот
    наконец размонтируется.
  */
  ...flexRow(0),
  alignItems: 'center',
  marginTop: vars.space.xs,
})

/**
 * Строка под кнопками: почему «в корзину» погашена. Прижата к ним вплотную —
 * `action` уже отбил себе отступ сверху, и колоночный зазор между кнопкой и
 * её же объяснением увёл бы объяснение к следующему блоку.
 */
export const note = style({
  marginTop: `calc(-1 * ${vars.space.sm})`,
})

/** Блок «коротко о покупке» отделён от строки действий чуть шире шага колонки. */
export const purchaseFacts = style({
  marginTop: vars.space.xs,
})

/**
 * Каркас на время загрузки повторяет пропорции `ProductGallery` (кадр `4 / 5`,
 * миниатюры по 72px) — иначе при подстановке товара страница подпрыгнула бы.
 */
export const skeletonGallery = style(flexColumn(12))

export const skeletonMedia = style({
  aspectRatio: '4 / 5',
  borderRadius: vars.radius.xxl,
  // Тот же потолок высоты, что и у настоящего кадра (см. `ProductGallery.css`).
  width: '100%',
  maxWidth: 'calc(40svh * 4 / 5)',
  alignSelf: 'center',
  ...media({
    md: { maxWidth: 'none', alignSelf: 'stretch' },
  }),
})

export const skeletonThumbs = style({
  ...flexRow(8),
  justifyContent: 'center',
  ...media({
    md: { justifyContent: 'flex-start' },
  }),
})

export const skeletonThumb = style({
  width: rem(72),
  aspectRatio: '1 / 1',
  borderRadius: vars.radius.lg,
})
