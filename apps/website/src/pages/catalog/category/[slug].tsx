import React from 'react'
import type { GetStaticPaths, GetStaticProps } from 'next'
import type { ICategory, IProduct } from 'widgets/types'
import { Text } from 'widgets/atoms'
import { Breadcrumbs, CategoryTiles, PurchaseFacts } from 'widgets/molecules'
import { ProductGrid } from 'widgets/organisms'
import { CatalogTemplate } from 'widgets/templates'
import { SiteLayout } from '@/layouts/SiteLayout'
import { AddToCartButton } from '@/components/AddToCartButton'
import { ClosedCycleNotice } from '@/components/ClosedCycleNotice'
import { JsonLd } from '@/components/JsonLd'
import { PageMeta } from '@/components/PageMeta'
import { WantedProductPrompt } from '@/components/WantedProductPrompt'
import { WishlistButton } from '@/components/WishlistButton'
import { isApiError } from '@/services/apiErrors'
import { getCategory, listCategories, listProducts } from '@/services/endpoints/catalog'
import { sharedActiveCycle, sharedCategories } from '@/services/staticData'
import { activeCycleFallback, type ISwrFallback } from '@/services/swrFallback'
import { descriptionParagraphs, productCountLabel } from '@/utils/brandPages'
import {
  categoryBreadcrumbs,
  categoryMetaDescription,
  categoryPath,
  categoryProductCounts,
  categorySection,
  categoryTitle,
  isCategoryIndexable,
  subcategoriesOf,
} from '@/utils/categoryPages'
import { breadcrumbsLd, productListLd } from '@/utils/jsonLd'
import { listingProduct } from '@/utils/productPages'
import { CATEGORY_PURCHASE_FACTS } from '@/utils/shopFacts'
import * as styles from '@/styles/brands.css'

/**
 * Страница категории (`SEO_PLAN.md`, 3.1): `/catalog/category/<slug>`.
 *
 * Адрес не `/catalog/<slug>`, как в плане: там живут товары, а единственности
 * слага между товарами и категориями API не держит (см. `CATEGORY_PATH_PREFIX`
 * в `utils/categoryPages.ts`). У подкатегории адрес свой и плоский - по её же
 * слагу; раздел показывает свои товары и товары подкатегорий (так же
 * фильтрует `?category=` на витрине) и ссылается на подкатегории.
 *
 * H1 - имя категории, как его написал владелец, без «в Бишкеке»: имена здесь
 * - типы товара в единственном числе («Крем», «Тонер», «Сыворотка»), и «Крем в
 * Бишкеке» читается как один крем. Город стоит в `<title>` и описании.
 *
 * Все товары категории - на одной странице, без `?page=`: так каждый товар
 * связан ссылкой прямо из HTML, а вариантов адреса, которым нужен
 * канонический, нет вовсе. Предохранитель - как у бренда, триста товаров.
 *
 * Текст владельца (`SEO_PLAN.md`, 3.3) - абзацами над сеткой, как на странице
 * бренда; приходит отдельным `GET /categories/{slug}`, потому что в общем
 * списке категорий, который несёт каждая страница, текстов нет. Индексацию
 * текст не меняет: у категории, в отличие от бренда, без него есть что
 * показать - подкатегории и товары одного типа.
 *
 * Индексируется с двух видимых товаров (`isCategoryIndexable`), иначе
 * `noindex, follow`. Пустая категория отвечает 200 с пожеланием к следующему
 * сбору, а не 404: на неё ведёт плитка раздела на главной.
 */

const REVALIDATE_SECONDS = 60

/** Потолок публичной ручки списка (`page_size` в `catalog/router.py`). */
const PAGE_SIZE = 100

/** Предохранитель: в самом большом разделе сейчас около сотни товаров. */
const MAX_PAGES = 3

/** Сколько карточек грузят фото сразу - как на витрине (`pages/catalog/index.tsx`). */
const PRIORITY_CARDS = 4

const NOT_FOUND = 404

interface ICategoryPageProps {
  category: ICategory
  /** Текст владельца для страницы; `null` - текста нет. */
  description: string | null
  /** Раздел подкатегории - для крошек и `<title>`; `null` - категория сама раздел. */
  section: ICategory | null
  /** Подкатегории раздела, в которых есть товары. */
  subcategories: ICategory[]
  products: IProduct[]
  /** Название категории по id - у товара приходит только `categoryId`. */
  categoryNames: Record<string, string>
  /** Состояние сбора для кеша SWR — см. `services/swrFallback.ts`. */
  fallback: ISwrFallback
}

/** Все товары категории (у раздела - с подкатегориями), страница за страницей. */
const collectProducts = async (slug: string): Promise<IProduct[]> => {
  const products: IProduct[] = []

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const chunk = await listProducts({ category: slug, page, pageSize: PAGE_SIZE })

    products.push(...chunk.items.map(listingProduct))

    if (chunk.items.length === 0 || products.length >= chunk.total) {
      break
    }
  }

  return products
}

export const getStaticPaths: GetStaticPaths = async () => {
  try {
    const categories = await listCategories()

    return {
      paths: categories.map(category => ({ params: { slug: category.slug } })),
      fallback: 'blocking',
    }
  } catch {
    // API недоступен на сборке — страницы соберутся по первому обращению.
    return { paths: [], fallback: 'blocking' }
  }
}

export const getStaticProps: GetStaticProps<ICategoryPageProps, { slug: string }> = async ({
  params,
}) => {
  const slug = params?.slug

  if (slug === undefined) {
    return { notFound: true }
  }

  /*
    Без своего `catch`: категория ищется в этом списке, и при недоступном API
    честнее упасть (ISR оставит прежнюю страницу), чем ответить 404 на живую
    категорию.
  */
  const [categories, cycle] = await Promise.all([
    sharedCategories(),
    sharedActiveCycle().catch(() => null),
  ])

  const category = categories.find(item => item.slug === slug)

  /*
    Прежних слагов у категорий нет (в отличие от товаров и брендов), так что
    сменённый адрес - честный 404, а не переадресация.
  */
  if (category === undefined) {
    return { notFound: true, revalidate: REVALIDATE_SECONDS }
  }

  const [products, description] = await Promise.all([
    collectProducts(slug),
    /*
      404 здесь - категория есть в списке, а ручки текста нет: сайт новее API
      на минуту выкладки. Страница тогда выходит без текста, а не 404. Прочие
      ошибки роняют перестройку - ISR оставит прежнюю страницу с текстом.
    */
    getCategory(slug).then(
      details => details.description,
      (error: unknown) => {
        if (isApiError(error) && error.status === NOT_FOUND) {
          return null
        }

        throw error
      }
    ),
  ])
  const counts = categoryProductCounts(categories, products)

  return {
    props: {
      category,
      description,
      section: categorySection(category, categories),
      subcategories: subcategoriesOf(category, categories).filter(
        item => (counts.get(item.slug) ?? 0) > 0
      ),
      products,
      categoryNames: Object.fromEntries(categories.map(item => [item.id, item.name])),
      fallback: activeCycleFallback(cycle),
    },
    revalidate: REVALIDATE_SECONDS,
  }
}

const CategoryPage: React.FC<ICategoryPageProps> = ({
  category,
  description,
  section,
  subcategories,
  products,
  categoryNames,
}) => {
  const breadcrumbs = categoryBreadcrumbs(category, section)
  const paragraphs = descriptionParagraphs(description)

  return (
    <SiteLayout>
      <PageMeta
        title={categoryTitle(category, section)}
        description={categoryMetaDescription(category, section, products.length)}
        path={categoryPath(category.slug)}
        isNoindex={!isCategoryIndexable(products.length)}
      />

      <JsonLd data={breadcrumbsLd(breadcrumbs)} />
      {products.length > 0 && <JsonLd data={productListLd(products)} />}

      <CatalogTemplate
        title={category.name}
        banner={
          <>
            <Breadcrumbs
              items={breadcrumbs.slice(0, -1).map(item => ({
                label: item.name,
                link: { href: item.path },
              }))}
              current={category.name}
            />
            <ClosedCycleNotice />
          </>
        }
        summary={
          products.length > 0 ? `${productCountLabel(products.length)} в каталоге` : undefined
        }
        /*
          Подкатегории раздела - чипами, теми же, что плитки разделов на главной:
          обычные ссылки на их страницы, а не фильтр.
        */
        filter={
          subcategories.length > 0 ? (
            <CategoryTiles
              categories={subcategories}
              buildHref={item => categoryPath(encodeURIComponent(item.slug))}
            />
          ) : undefined
        }
      >
        {/*
          Текст владельца - простыми абзацами, как у бренда. Строка выводится
          как текст: React экранирует её, разметка из админки не исполнится.
        */}
        {paragraphs.length > 0 && (
          <div className={styles.about}>
            {paragraphs.map((paragraph, index) => (
              // Абзацы статичны и могут повторяться - ключ по позиции.
              <Text key={index}>{paragraph}</Text>
            ))}
          </div>
        )}

        <ProductGrid
          products={products}
          buildHref={product => `/catalog/${product.slug}`}
          categoryNames={categoryNames}
          priorityCount={PRIORITY_CARDS}
          renderAction={product =>
            product.inStock ? <AddToCartButton product={product} isCompact={true} /> : null
          }
          renderMediaAction={product => (
            <WishlistButton productId={product.id} productName={product.name} />
          )}
          emptyState={
            <WantedProductPrompt description="В этой категории пока нет товаров - расскажите, что вы ищете, и мы постараемся добавить это в следующий сбор" />
          }
        />

        {/*
          Модель сбора, цены без сравнений, доставка с Казахстаном и оплата -
          из `utils/shopFacts.ts`, те же строки, что на странице бренда.
        */}
        <div className={styles.facts}>
          <PurchaseFacts facts={CATEGORY_PURCHASE_FACTS} />
        </div>
      </CatalogTemplate>
    </SiteLayout>
  )
}

export default CategoryPage
