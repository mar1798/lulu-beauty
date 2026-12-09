import type { IAdminArticle, IAdminArticleValues, IPage, IProduct } from 'widgets/types'
import { api } from '../api'

/**
 * Статьи раздела `/guides` (`SEO_PLAN.md`, фаза 7): публичные ручки для
 * страниц (с сервера, в `getStaticProps`) и админские - для `/admin/articles`.
 * Тексты статей пишет владелец; код их не сочиняет.
 */

/** Статья в оглавлении `/guides` и в карте сайта - только опубликованные. */
export interface IArticleListItem {
  slug: string
  title: string
  lead: string
  /** Дата первой публикации, ISO. */
  publishedAt: string
  updatedAt: string
  /** Живые товары статьи (снятые не считаются) - для правила индексации. */
  productCount: number
  categoryCount: number
}

/** Категория, на которую ссылается статья: ссылка на `/catalog/category/<slug>`. */
export interface IArticleCategory {
  id: string
  name: string
  slug: string
}

/** Страница опубликованной статьи. */
export interface IArticlePage {
  slug: string
  title: string
  lead: string
  /** Простой текст с разметкой владельца (`widgets/utils`, `parseArticleBody`), не HTML. */
  body: string
  publishedAt: string
  updatedAt: string
  /** Только живые товары, в порядке владельца - карточками каталога. */
  products: IProduct[]
  categories: IArticleCategory[]
}

/** Опубликованные статьи, новые первыми. */
export const listArticles = (): Promise<IArticleListItem[]> => api.get('/articles')

/** Опубликованная статья; черновик и незнакомый адрес - одинаковый 404 `article_not_found`. */
export const getArticle = (slug: string): Promise<IArticlePage> =>
  api.get(`/articles/${encodeURIComponent(slug)}`)

/** Все статьи для админки, черновики тоже, недавно правленные первыми. */
export const listAdminArticles = (): Promise<IAdminArticle[]> => api.get('/admin/articles')

/**
 * Новая статья. Занятый адрес - 409 `article_slug_taken`; публикация без
 * вводки или текста - 422 `article_incomplete`.
 */
export const createArticle = (values: IAdminArticleValues): Promise<IAdminArticle> =>
  api.post('/admin/articles', { body: values })

/** Статья целиком, ссылки - новым списком в нужном порядке. */
export const updateArticle = (
  articleId: string,
  values: IAdminArticleValues
): Promise<IAdminArticle> =>
  api.put(`/admin/articles/${encodeURIComponent(articleId)}`, { body: values })

/** Удаление насовсем: страница статьи станет 404. */
export const deleteArticle = (articleId: string): Promise<void> =>
  api.remove(`/admin/articles/${encodeURIComponent(articleId)}`)

/** Сколько товаров показывает поиск в форме статьи - столько же, сколько в конструкторе акций. */
const ARTICLE_PRODUCT_SEARCH_LIMIT = 8

/**
 * Поиск товара для ссылок статьи: тот же `GET /admin/products`, что у списка
 * товаров админки, - живые товары по слову из названия.
 */
export const searchProductsForArticle = async (query: string): Promise<IProduct[]> => {
  const page = await api.get<IPage<IProduct>>('/admin/products', {
    query: { q: query, pageSize: ARTICLE_PRODUCT_SEARCH_LIMIT },
  })

  return page.items
}
