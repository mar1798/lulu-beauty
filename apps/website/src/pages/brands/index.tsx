import React from 'react'
import type { GetStaticProps } from 'next'
import { Text } from 'widgets/atoms'
import { BrandIndex, Breadcrumbs } from 'widgets/molecules'
import { CatalogTemplate } from 'widgets/templates'
import { SiteLayout } from '@/layouts/SiteLayout'
import { JsonLd } from '@/components/JsonLd'
import { PageMeta } from '@/components/PageMeta'
import { listBrandPages, type IBrandListItem } from '@/services/endpoints/catalog'
import { BRANDS_HUB, brandPath, brandsHubBreadcrumbs } from '@/utils/brandPages'
import { breadcrumbsLd } from '@/utils/jsonLd'

/**
 * Оглавление брендов (`SEO_PLAN.md`, 3.2): все бренды, у которых сейчас есть
 * товары в каталоге, по алфавиту, с русскими написаниями.
 *
 * Статика с ISR, как витрина: бренды меняются импортом и правкой справочника,
 * минута устаревания приемлема, а админка после правки бренда пересобирает
 * страницу сразу (`refreshPublicPages`). Сама страница индексируется всегда - в
 * отличие от страниц брендов без текста: это навигация по каталогу, и ссылки
 * с неё ведут на каждый бренд.
 */

const REVALIDATE_SECONDS = 60

interface IBrandsPageProps {
  /** Пусто и при недоступном API: ISR подхватит позже, сборка не падает. */
  brands: IBrandListItem[]
}

export const getStaticProps: GetStaticProps<IBrandsPageProps> = async () => {
  try {
    return { props: { brands: await listBrandPages() }, revalidate: REVALIDATE_SECONDS }
  } catch {
    return { props: { brands: [] }, revalidate: REVALIDATE_SECONDS }
  }
}

const BrandsPage: React.FC<IBrandsPageProps> = ({ brands }) => {
  const breadcrumbs = brandsHubBreadcrumbs()

  return (
    <SiteLayout>
      <PageMeta
        title={BRANDS_HUB.title}
        description={BRANDS_HUB.description}
        path={BRANDS_HUB.path}
      />

      <JsonLd data={breadcrumbsLd(breadcrumbs)} />

      <CatalogTemplate
        title={BRANDS_HUB.name}
        banner={
          <Breadcrumbs
            items={breadcrumbs.slice(0, -1).map(item => ({
              label: item.name,
              link: { href: item.path },
            }))}
            current={BRANDS_HUB.name}
          />
        }
        summary={brands.length > 0 ? 'Все бренды каталога - по алфавиту' : undefined}
      >
        {brands.length > 0 ? (
          <BrandIndex brands={brands} buildHref={brand => brandPath(brand.slug)} />
        ) : (
          <Text tone="secondary">Список брендов сейчас недоступен - загляните в каталог.</Text>
        )}
      </CatalogTemplate>
    </SiteLayout>
  )
}

export default BrandsPage
