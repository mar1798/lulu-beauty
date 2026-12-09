import React from 'react'
import type { GetStaticPaths, GetStaticProps } from 'next'
import type { ICategory } from 'widgets/types'
import { Heading, Text } from 'widgets/atoms'
import { ArticleBody, Breadcrumbs, CategoryTiles } from 'widgets/molecules'
import { ProductShelf } from 'widgets/organisms'
import { CatalogTemplate } from 'widgets/templates'
import { formatDate } from 'widgets/utils'
import { SiteLayout } from '@/layouts/SiteLayout'
import { AddToCartButton } from '@/components/AddToCartButton'
import { JsonLd } from '@/components/JsonLd'
import { PageMeta } from '@/components/PageMeta'
import { WishlistButton } from '@/components/WishlistButton'
import { isApiError } from '@/services/apiErrors'
import { getArticle, listArticles, type IArticlePage } from '@/services/endpoints/articles'
import { sharedActiveCycle, sharedCategories } from '@/services/staticData'
import { activeCycleFallback, type ISwrFallback } from '@/services/swrFallback'
import {
  articleBreadcrumbs,
  articleMetaDescription,
  articlePath,
  articleTitle,
  isArticleIndexable,
} from '@/utils/articlePages'
import { categoryPath } from '@/utils/categoryPages'
import { articleLd, breadcrumbsLd } from '@/utils/jsonLd'
import { productPath } from '@/utils/productPages'
import * as styles from '@/styles/articles.css'

/**
 * Статья раздела `/guides` (`SEO_PLAN.md`, фаза 7): H1 - заголовок, даты
 * публикации и правки, вводка, текст владельца, товары статьи карточками
 * каталога и её категории ссылками на страницы категорий. Крошки «Главная /
 * Статьи / {Заголовок}» с `BreadcrumbList` и разметка `Article`.
 *
 * Текст пишет владелец в админке; код его не сочиняет и не дополняет. Текст
 * хранится простым, с разметкой «## » и «- », и рисуется `ArticleBody`
 * React-элементами - HTML из базы на страницу не попадает.
 *
 * Индексируется, только когда статья ссылается минимум на два живых товара и
 * одну категорию (правило плана); иначе `noindex, follow`. Черновик и
 * незнакомый адрес - 404: API их не различает.
 *
 * `fallback: 'blocking'` и ISR - как у страницы бренда: образ собирается без
 * API, и страница статьи появляется по первому обращению; сохранение в
 * админке пересобирает её сразу (`refreshPublicPages`).
 */

const REVALIDATE_SECONDS = 60

const NOT_FOUND = 404

interface IArticlePageProps {
  article: IArticlePage
  /** Название категории по id - у товара приходит только `categoryId`. */
  categoryNames: Record<string, string>
  /** Состояние сбора для кеша SWR — см. `services/swrFallback.ts`. */
  fallback: ISwrFallback
}

/** День публикации и день правки - по одному календарю магазина (`formatDate`). */
const isSameDay = (left: string, right: string): boolean => formatDate(left) === formatDate(right)

/** Главное фото первого товара статьи, у которого оно есть, - для `image` разметки. */
const firstProductImage = (article: IArticlePage): string | null => {
  for (const product of article.products) {
    const image = product.images.find(candidate => candidate.isPrimary) ?? product.images[0]

    if (image !== undefined) {
      return image.url
    }
  }

  return null
}

/** Категории статьи в форме, которую рисует `CategoryTiles`: порядок - порядок владельца. */
const asTiles = (article: IArticlePage): ICategory[] =>
  article.categories.map((category, index) => ({
    id: category.id,
    name: category.name,
    slug: category.slug,
    sortOrder: index,
    parentId: null,
  }))

export const getStaticPaths: GetStaticPaths = async () => {
  try {
    const articles = await listArticles()

    return {
      paths: articles.map(article => ({ params: { slug: article.slug } })),
      fallback: 'blocking',
    }
  } catch {
    // API недоступен на сборке — страницы соберутся по первому обращению.
    return { paths: [], fallback: 'blocking' }
  }
}

export const getStaticProps: GetStaticProps<IArticlePageProps, { slug: string }> = async ({
  params,
}) => {
  const slug = params?.slug

  if (slug === undefined) {
    return { notFound: true }
  }

  try {
    const [article, categories, cycle] = await Promise.all([
      getArticle(slug),
      sharedCategories().catch(() => []),
      sharedActiveCycle().catch(() => null),
    ])

    return {
      props: {
        article,
        categoryNames: Object.fromEntries(categories.map(category => [category.id, category.name])),
        fallback: activeCycleFallback(cycle),
      },
      revalidate: REVALIDATE_SECONDS,
    }
  } catch (error) {
    // Черновик, удалённая статья и незнакомый адрес - один и тот же 404.
    if (isApiError(error) && error.status === NOT_FOUND) {
      return { notFound: true, revalidate: REVALIDATE_SECONDS }
    }

    throw error
  }
}

const ArticlePage: React.FC<IArticlePageProps> = ({ article, categoryNames }) => {
  const path = articlePath(article.slug)
  const breadcrumbs = articleBreadcrumbs(article)
  const isIndexable = isArticleIndexable({
    productCount: article.products.length,
    categoryCount: article.categories.length,
  })

  return (
    <SiteLayout>
      <PageMeta
        title={articleTitle(article)}
        description={articleMetaDescription(article)}
        path={path}
        isNoindex={!isIndexable}
      />

      <JsonLd data={breadcrumbsLd(breadcrumbs)} />
      <JsonLd data={articleLd(article, firstProductImage(article))} />

      <CatalogTemplate
        title={article.title}
        banner={
          <Breadcrumbs
            items={breadcrumbs.slice(0, -1).map(item => ({
              label: item.name,
              link: { href: item.path },
            }))}
            current={article.title}
          />
        }
      >
        <div className={styles.content}>
          <div className={styles.head}>
            {/* Даты видны на странице: разметка `Article` повторяет ровно их. */}
            <p className={styles.dates}>
              <span>
                Опубликовано{' '}
                <time dateTime={article.publishedAt}>{formatDate(article.publishedAt)}</time>
              </span>
              {!isSameDay(article.publishedAt, article.updatedAt) && (
                <span>
                  Обновлено{' '}
                  <time dateTime={article.updatedAt}>{formatDate(article.updatedAt)}</time>
                </span>
              )}
            </p>
            {article.lead !== '' && <p className={styles.lead}>{article.lead}</p>}
          </div>

          <ArticleBody body={article.body} />

          {/*
            Товары статьи - той же полкой, что под карточкой товара: карточки
            каталога с ценой и кнопками. Снятые товары API уже убрал.
          */}
          {article.products.length > 0 && (
            <ProductShelf
              title="Товары из статьи"
              products={article.products}
              categoryNames={categoryNames}
              buildHref={product => productPath(product.slug)}
              renderAction={product =>
                product.inStock ? <AddToCartButton product={product} isCompact={true} /> : null
              }
              renderMediaAction={product => (
                <WishlistButton productId={product.id} productName={product.name} />
              )}
            />
          )}

          {article.categories.length > 0 && (
            <section className={styles.links} aria-labelledby="article-categories">
              <Heading level={2} size="md" id="article-categories">
                Категории каталога
              </Heading>
              <Text tone="secondary" size="sm">
                Все товары по теме статьи - на страницах категорий.
              </Text>
              <CategoryTiles
                categories={asTiles(article)}
                buildHref={category => categoryPath(encodeURIComponent(category.slug))}
              />
            </section>
          )}
        </div>
      </CatalogTemplate>
    </SiteLayout>
  )
}

export default ArticlePage
