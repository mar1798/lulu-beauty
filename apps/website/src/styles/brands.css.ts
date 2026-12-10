import { style } from '@vanilla-extract/css'
import { rem } from 'widgets/styling/lib'
import { flexColumn } from 'widgets/styling/mixin'

/**
 * Страница бренда (`pages/brands/[slug].tsx`); текст владельца и блок фактов
 * берёт и страница категории (`pages/catalog/category/[slug].tsx`).
 *
 * Живёт в приложении, а не в `widgets`: раскладку держит `CatalogTemplate`, а
 * здесь только колонка текста владельца над сеткой и ширина блока «Коротко о
 * покупке» под ней - из чего собраны слоты, решает страница.
 */

/** Текст о бренде или категории: абзацы колонкой, шириной для чтения, а не во весь экран. */
export const about = style({
  ...flexColumn(12),
  maxWidth: rem(720),
})

/** «Коротко о покупке» - той же ширины, что текст: это справка, а не витрина. */
export const facts = style({
  maxWidth: rem(720),
})
