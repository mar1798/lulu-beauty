import type { ICategory, IProduct } from 'widgets/types'
import { categoryBreadcrumbs } from '@/utils/categoryPages'
import type { IBreadcrumb } from '@/utils/jsonLd'

/**
 * Страница товара (`SEO_PLAN.md`, 3.4): крошки по дереву категорий и подбор
 * товаров для полок «Другие товары {Бренд}» и «Похожие товары».
 *
 * Модуль чистый, как `categoryPages.ts`: его читают страница товара в
 * `getStaticProps` и тесты, без подмен.
 */

/**
 * Адрес страницы товара. Единственное определение: его же пересобирает
 * админка (`services/endpoints/revalidate.ts` реэкспортирует отсюда), так что
 * ссылка и ревалидируемый путь не разойдутся.
 */
export const productPath = (slug: string): string => `/catalog/${slug}`

/** Сколько карточек на полке: один ряд сетки каталога на десктопе, два - на телефоне. */
export const PRODUCT_SHELF_SIZE = 4

/**
 * Сколько кандидатов страница берёт у `GET /products` на каждую полку.
 *
 * С запасом на исключения: из выдачи категории уходят сам товар и до четырёх
 * товаров полки бренда, так что меньше девяти не хватило бы даже на полную
 * полку. Двенадцать - ещё и запас на порядок «сначала в наличии»: он
 * выбирает из этих двенадцати, а не из всей категории (см. `shelfOrder`).
 */
export const RELATED_FETCH_SIZE = 12

/**
 * Крошки товара: «Главная / Каталог / {Раздел} / {Подкатегория} / {Товар}» -
 * звенья категорий те же, что у страницы категории (`categoryBreadcrumbs`),
 * и ведут на её страницы. Товар без категории - «Главная / Каталог / {Товар}».
 *
 * Бренда в цепочке нет, хотя пример плана его ставит («… / Anua / товар»):
 * крошки описывают иерархию сайта, а страница бренда не лежит внутри
 * категории - `/brands/anua` не дочерняя у «Уход за лицом», и в
 * `BreadcrumbList` такая цепочка утверждала бы несуществующую вложенность.
 * Бренд связан с товаром отдельно: меткой над названием и полкой
 * «Другие товары {Бренд}» со ссылкой на его страницу.
 *
 * Один массив - и для видимых крошек, и для `BreadcrumbList`.
 */
export const productBreadcrumbs = (
  product: Pick<IProduct, 'name' | 'slug'>,
  category: ICategory | null,
  section: ICategory | null
): IBreadcrumb[] => [
  ...(category === null
    ? [
        { name: 'Главная', path: '/' },
        { name: 'Каталог', path: '/catalog' },
      ]
    : categoryBreadcrumbs(category, section)),
  { name: product.name, path: productPath(product.slug) },
]

/**
 * Товар для сетки - без описаний. Карточке они не нужны, а в данных страницы
 * сотня описаний в двух видах (текст и HTML) - это сотни килобайт впустую.
 */
export const listingProduct = (product: IProduct): IProduct => ({
  ...product,
  description: null,
  descriptionHtml: null,
})

/**
 * Товар для полки: как в сетке, и вдобавок одна фотография - та, что
 * показывает карточка (помеченная `isPrimary`, иначе первая). Остальные
 * карточке не нужны, а в данные страницы товара уходит до восьми таких товаров.
 */
export const shelfProduct = (product: IProduct): IProduct => {
  const image = product.images.find(candidate => candidate.isPrimary) ?? product.images[0]

  return { ...listingProduct(product), images: image === undefined ? [] : [image] }
}

/**
 * Порядок полки: сначала то, что можно взять в этом сборе, дальше - в порядке
 * выдачи каталога по умолчанию (новинки первыми, `CATALOG_SORT_DEFAULT`).
 * Сортировка устойчивая, так что внутри «в наличии» и «нет в сборе» порядок
 * каталога сохраняется, и одна и та же выдача всегда даёт одну и ту же полку.
 */
export const shelfOrder = <T extends Pick<IProduct, 'inStock'>>(products: readonly T[]): T[] =>
  [...products].sort((left, right) => Number(right.inStock) - Number(left.inStock))

export interface IRelatedProducts<T> {
  /** «Другие товары {Бренд}». */
  brand: T[]
  /** «Похожие товары» - из той же категории, без тех, что уже на полке бренда. */
  similar: T[]
}

/**
 * Полки под товаром из двух выдач `GET /products` - по бренду и по категории.
 *
 * Сам товар не попадает ни на одну полку, и один товар не стоит на двух
 * сразу: полка бренда собирается первой, «Похожие» её пропускают. Повтор
 * внутри одной выдачи (на стыке страниц его не бывает, но выдача - чужие
 * данные) тоже отсекается. Пустая полка остаётся пустой - страница её не
 * рисует.
 */
export const pickRelatedProducts = <T extends Pick<IProduct, 'id' | 'inStock'>>(
  currentId: string,
  brandCandidates: readonly T[],
  categoryCandidates: readonly T[],
  limit: number = PRODUCT_SHELF_SIZE
): IRelatedProducts<T> => {
  const taken = new Set([currentId])

  const take = (candidates: readonly T[]): T[] => {
    const shelf: T[] = []

    for (const product of shelfOrder(candidates)) {
      if (shelf.length >= limit) {
        break
      }

      if (!taken.has(product.id)) {
        taken.add(product.id)
        shelf.push(product)
      }
    }

    return shelf
  }

  const brand = take(brandCandidates)

  return { brand, similar: take(categoryCandidates) }
}
