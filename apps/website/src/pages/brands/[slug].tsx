import React from 'react'
import type { GetStaticPaths, GetStaticProps } from 'next'
import type { IProduct } from 'widgets/types'
import { Text } from 'widgets/atoms'
import { Breadcrumbs, PurchaseFacts } from 'widgets/molecules'
import { ProductGrid } from 'widgets/organisms'
import { CatalogTemplate } from 'widgets/templates'
import { SiteLayout } from '@/layouts/SiteLayout'
import { AddToCartButton } from '@/components/AddToCartButton'
import { ClosedCycleNotice } from '@/components/ClosedCycleNotice'
import { JsonLd } from '@/components/JsonLd'
import { PageMeta } from '@/components/PageMeta'
import { WishlistButton } from '@/components/WishlistButton'
import { isApiError } from '@/services/apiErrors'
import {
  getBrand,
  listBrandPages,
  listProducts,
  movedBrandSlug,
  type IBrandPage,
} from '@/services/endpoints/catalog'
import { sharedActiveCycle, sharedCategories } from '@/services/staticData'
import { activeCycleFallback, type ISwrFallback } from '@/services/swrFallback'
import {
  brandBreadcrumbs,
  brandHeading,
  brandMetaDescription,
  brandPath,
  brandSpellingLine,
  brandTitle,
  descriptionParagraphs,
  isBrandIndexable,
} from '@/utils/brandPages'
import { breadcrumbsLd, productListLd } from '@/utils/jsonLd'
import { BRAND_PURCHASE_FACTS } from '@/utils/shopFacts'
import * as styles from '@/styles/brands.css'

/**
 * Страница бренда (`SEO_PLAN.md`, 3.2, минимальная версия): H1 «{Бренд} в
 * Бишкеке», текст владельца, все товары бренда, блок «Коротко о покупке»,
 * под ним русские написания видимой строкой, и крошки с `BreadcrumbList` + `ItemList`.
 *
 * Индексируется, только когда у бренда есть текст владельца и хотя бы два
 * товара (`isBrandIndexable`); иначе `noindex, follow` - страница открыта
 * людям и ведёт на товары, но в выдачу не просится. Текст о бренде код не
 * пишет: его вписывает владелец в админке «Бренды».
 *
 * `fallback: 'blocking'` и ISR - как у карточки товара, и по той же причине:
 * образ собирается без API, так что на проде страница бренда появляется по
 * первому обращению. Прежний адрес бренда (`former_slugs`) API отдаёт как
 * `brand_moved` с нынешним слагом, и страница отвечает постоянной
 * переадресацией (308), как переименованный товар (8.3).
 */

const REVALIDATE_SECONDS = 60

/** Потолок публичной ручки списка (`page_size` в `catalog/router.py`). */
const PAGE_SIZE = 100

/**
 * Предохранитель: у бренда сейчас единицы и десятки товаров, три сотни - с
 * запасом на порядок. Если бренд перерастёт, страница покажет первые триста,
 * новинки первыми, а не упрётся в бесконечную пагинацию.
 */
const MAX_PAGES = 3

/** Сколько карточек грузят фото сразу - как на витрине (`pages/catalog/index.tsx`). */
const PRIORITY_CARDS = 4

const NOT_FOUND = 404

interface IBrandPageProps {
  brand: IBrandPage
  products: IProduct[]
  /** Название категории по id - у товара приходит только `categoryId`. */
  categoryNames: Record<string, string>
  /** Состояние сбора для кеша SWR — см. `services/swrFallback.ts`. */
  fallback: ISwrFallback
}

/** Все товары бренда, страница за страницей. Фильтр - по слагу из справочника. */
const collectProducts = async (slug: string): Promise<IProduct[]> => {
  const products: IProduct[] = []

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const chunk = await listProducts({ brand: slug, page, pageSize: PAGE_SIZE })

    products.push(...chunk.items)

    if (chunk.items.length === 0 || products.length >= chunk.total) {
      break
    }
  }

  return products
}

export const getStaticPaths: GetStaticPaths = async () => {
  try {
    const brands = await listBrandPages()

    return { paths: brands.map(brand => ({ params: { slug: brand.slug } })), fallback: 'blocking' }
  } catch {
    // API недоступен на сборке — страницы соберутся по первому обращению.
    return { paths: [], fallback: 'blocking' }
  }
}

export const getStaticProps: GetStaticProps<IBrandPageProps, { slug: string }> = async ({
  params,
}) => {
  const slug = params?.slug

  if (slug === undefined) {
    return { notFound: true }
  }

  try {
    const [brand, products, categories, cycle] = await Promise.all([
      getBrand(slug),
      collectProducts(slug),
      sharedCategories().catch(() => []),
      sharedActiveCycle().catch(() => null),
    ])

    /*
      Все товары бренда сняты - показывать нечего. Честный 404, а не пустая
      сетка: бренд вернётся на страницу вместе со своими товарами.
    */
    if (brand.productCount === 0 || products.length === 0) {
      return { notFound: true, revalidate: REVALIDATE_SECONDS }
    }

    return {
      props: {
        brand,
        products,
        categoryNames: Object.fromEntries(categories.map(category => [category.id, category.name])),
        fallback: activeCycleFallback(cycle),
      },
      revalidate: REVALIDATE_SECONDS,
    }
  } catch (error) {
    // Бренд сменил адрес: старый навсегда ведёт на новый, как у товара (8.3).
    const moved = movedBrandSlug(error)

    if (moved !== null) {
      return {
        redirect: { destination: brandPath(encodeURIComponent(moved)), permanent: true },
        revalidate: REVALIDATE_SECONDS,
      }
    }

    if (isApiError(error) && error.status === NOT_FOUND) {
      return { notFound: true, revalidate: REVALIDATE_SECONDS }
    }

    throw error
  }
}

const BrandPage: React.FC<IBrandPageProps> = ({ brand, products, categoryNames }) => {
  const path = brandPath(brand.slug)
  const breadcrumbs = brandBreadcrumbs(brand)
  const spelling = brandSpellingLine(brand)
  const paragraphs = descriptionParagraphs(brand.description)

  return (
    <SiteLayout>
      <PageMeta
        title={brandTitle(brand)}
        description={brandMetaDescription(brand)}
        path={path}
        isNoindex={!isBrandIndexable(brand)}
      />

      <JsonLd data={breadcrumbsLd(breadcrumbs)} />
      <JsonLd data={productListLd(products)} />

      <CatalogTemplate
        title={brandHeading(brand)}
        banner={
          <>
            <Breadcrumbs
              items={breadcrumbs.slice(0, -1).map(item => ({
                label: item.name,
                link: { href: item.path },
              }))}
              current={brand.name}
            />
            <ClosedCycleNotice />
          </>
        }
      >
        {/*
          Текст владельца - простыми абзацами. Строка выводится как текст:
          React экранирует её, так что разметка из админки здесь не исполнится.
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
        />

        {/*
          Модель сбора, цены без сравнений, доставка с Казахстаном и оплата -
          из `utils/shopFacts.ts`, тех же строк, что на карточке товара.
        */}
        <div className={styles.facts}>
          <PurchaseFacts facts={BRAND_PURCHASE_FACTS} />
        </div>

        {/*
          Русские написания - последней мелкой строкой: «B:Lab (Б Лаб, Би Лаб)».
          Покупателю они не нужны на виду, но по ним ищут (`SEO_PLAN.md`, 3.2),
          поэтому стоят видимым текстом: скрытый поисковик считает уловкой.
        */}
        {spelling !== null && (
          <Text tone="muted" size="xs">
            {spelling}
          </Text>
        )}
      </CatalogTemplate>
    </SiteLayout>
  )
}

export default BrandPage
