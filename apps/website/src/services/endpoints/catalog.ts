import type { ICategory, ICategoryDetails, IPage, IProduct } from 'widgets/types'
import { api } from '../api'
import { isApiError } from '../apiErrors'

/**
 * Публичный каталог: доступен и с сервера (getStaticProps/ISR), и из браузера.
 * Авторизация не нужна ни там, ни там.
 */

export interface IProductListParams {
  /**
   * **Slug** категории, а не её id: бэк сравнивает `Category.slug`
   * (`app/catalog/service.py`), хотя в `IProduct` лежит `categoryId`.
   * Экрану каталога нужна карта id → slug из `listCategories()`.
   */
  category?: string
  /**
   * Бренд: имя (так его передаёт фильтр каталога, значения из `listBrands()`)
   * или слаг из справочника брендов (так его передаёт страница бренда).
   * Бэкенд узнаёт бренд по слагу, имени, прежнему или русскому написанию.
   */
  brand?: string
  inStock?: boolean
  /** Только отмеченные владельцем для героя главной (`IProduct.isFeatured`). */
  featured?: boolean
  q?: string
  page?: number
  pageSize?: number
  /** Без значения бэкенд отдаёт новинки первыми (`CATALOG_SORT_DEFAULT`). */
  sort?: ICatalogSort
}

/**
 * Порядок витрины — три готовых варианта, а не колонка с направлением, как в
 * админке: «сначала старые» или «по названию» покупателю не нужны.
 */
export const CATALOG_SORTS = ['new', 'price_asc', 'price_desc'] as const

export type ICatalogSort = (typeof CATALOG_SORTS)[number]

/** То, что бэкенд делает без параметра, — поэтому в адрес оно не пишется. */
export const CATALOG_SORT_DEFAULT: ICatalogSort = 'new'

export const listCategories = (): Promise<ICategory[]> => api.get('/categories')

/**
 * Категория с текстом владельца - для её страницы. 404 `category_not_found`,
 * если такого слага нет: прежних слагов у категорий не бывает.
 */
export const getCategory = (slug: string): Promise<ICategoryDetails> =>
  api.get(`/categories/${encodeURIComponent(slug)}`)

/** Бренды, реально встречающиеся в каталоге, — варианты для фильтра. */
export const listBrands = (): Promise<string[]> => api.get('/brands')

/** Публичная ручка списка товаров держит snake_case-параметры (в отличие от админской). */
export const listProducts = (params: IProductListParams = {}): Promise<IPage<IProduct>> =>
  api.get('/products', {
    query: {
      category: params.category,
      brand: params.brand,
      in_stock: params.inStock,
      featured: params.featured,
      q: params.q,
      page: params.page,
      page_size: params.pageSize,
      sort: params.sort,
    },
  })

export const getProduct = (slug: string): Promise<IProduct> =>
  api.get(`/products/${encodeURIComponent(slug)}`)

/** Слаг рядом с кодом переезда; `null` — ошибка о другом или слага в теле нет. */
const movedSlug = (error: unknown, code: string): string | null => {
  if (!isApiError(error) || error.code !== code) {
    return null
  }

  const slug = error.extra.slug

  return typeof slug === 'string' && slug !== '' ? slug : null
}

/**
 * Нынешний адрес товара, если `getProduct` упал на его прежнем слаге.
 *
 * API отвечает на старый слаг 404 с кодом `product_moved` и актуальным `slug` в
 * теле, а не переадресацией: `fetch` прошёл бы её сам, и страница отрисовала бы
 * товар под старым адресом. Цепочка переименований приходит уже свёрнутой —
 * всегда последний слаг. `null` — ошибка о другом.
 */
export const movedProductSlug = (error: unknown): string | null => movedSlug(error, 'product_moved')

/** Бренд в оглавлении `/brands` — только бренды, у которых есть товары в каталоге. */
export interface IBrandListItem {
  name: string
  slug: string
  /** Русские написания («Б Лаб», «Би Лаб»). */
  altNames: string[]
  /** Товаров в каталоге (снятые не считаются), всегда хотя бы один. */
  productCount: number
  /** Владелец написал текст о бренде — с двумя товарами страница идёт в индекс. */
  hasDescription: boolean
}

/** Страница бренда: бренд, текст владельца и число товаров в каталоге. */
export interface IBrandPage {
  name: string
  slug: string
  altNames: string[]
  /** Простой текст, абзацы через пустую строку; `null` — текста ещё нет. */
  description: string | null
  /** Ноль — все товары бренда сняты, страницы у него нет. */
  productCount: number
}

/**
 * Оглавление брендов. Своя ручка, а не `GET /brands`: тот остаётся списком имён
 * для фильтра каталога и главной.
 */
export const listBrandPages = (): Promise<IBrandListItem[]> => api.get('/brand-pages')

export const getBrand = (slug: string): Promise<IBrandPage> =>
  api.get(`/brands/${encodeURIComponent(slug)}`)

/**
 * Нынешний адрес бренда, если `getBrand` упал на его прежнем слаге: 404
 * `brand_moved` с актуальным `slug`, ровно как у товара (`movedProductSlug`).
 */
export const movedBrandSlug = (error: unknown): string | null => movedSlug(error, 'brand_moved')

/**
 * Подсказки для поиска в шапке: три группы под один запрос.
 *
 * Отдельная ручка, а не `listProducts` с маленьким `pageSize`: там страница
 * каталога с полными товарами, а здесь выпадающий список, которому нужны ещё
 * категории и бренды, а из товара — одна картинка вместо всех.
 */
export interface ISuggestProduct {
  id: string
  name: string
  slug: string
  brand: string | null
  /** Цена самого дешёвого варианта, когда цены разные (см. `priceVaries`). */
  priceCents: number
  /** Сколько вариантов у товара — объёмов и тонов. */
  variantCount: number
  /**
   * Варианты стоят по-разному — цена в строке подписывается «от». Не
   * `variantCount > 1`: помада в десяти тонах стоит одинаково.
   */
  priceVaries: boolean
  inStock: boolean
  imageUrl: string | null
  imageAlt: string | null
}

export interface ISearchSuggestions {
  categories: { name: string; slug: string }[]
  brands: string[]
  products: ISuggestProduct[]
}

/** Пустой запрос ручка не принимает (422) — вызывать её незачем. */
export const SUGGEST_MIN_LENGTH = 1

/** И длиннее 255 символов тоже не принимает: поле в шапке обрезает набор по этой длине. */
export const SUGGEST_MAX_LENGTH = 255

export const suggestSearch = (q: string): Promise<ISearchSuggestions> =>
  api.get('/search/suggest', { query: { q } })
