import React from 'react'
import type { IInfoTemplateProps } from 'widgets/types'
import { Breadcrumbs } from 'widgets/molecules'
import { InfoTemplate } from 'widgets/templates'
import { SiteLayout } from '@/layouts/SiteLayout'
import { JsonLd } from '@/components/JsonLd'
import { PageMeta } from '@/components/PageMeta'
import { breadcrumbsLd } from '@/utils/jsonLd'
import { infoBreadcrumbs, type IInfoPage } from '@/utils/infoPages'

interface IInfoPageProps extends Omit<IInfoTemplateProps, 'title' | 'breadcrumbs'> {
  page: IInfoPage
}

/**
 * Каркас справочной страницы: мета, крошки и их `BreadcrumbList`, шаблон.
 *
 * Общий для «Доставки и оплаты», «О магазине» и «Контактов», чтобы три страницы
 * не держали три копии одной и той же обвязки. Крошки строятся из одного
 * массива (`infoBreadcrumbs`) и для разметки, и для видимой цепочки: поисковик
 * сверяет их звено в звено.
 */
export const InfoPage: React.FC<IInfoPageProps> = ({ page, ...template }) => {
  const breadcrumbs = infoBreadcrumbs(page)

  return (
    <SiteLayout>
      <PageMeta title={page.title} description={page.description} path={page.path} />

      <JsonLd data={breadcrumbsLd(breadcrumbs)} />

      <InfoTemplate
        {...template}
        title={page.name}
        breadcrumbs={
          <Breadcrumbs
            items={breadcrumbs.slice(0, -1).map(item => ({
              label: item.name,
              link: { href: item.path },
            }))}
            current={page.name}
          />
        }
      />
    </SiteLayout>
  )
}
