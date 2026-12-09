import React from 'react'
import type { GetStaticProps } from 'next'
import { PHASE_PRODUCTION_BUILD } from 'next/constants'
import { Text } from 'widgets/atoms'
import { ArticleIndex, Breadcrumbs } from 'widgets/molecules'
import { CatalogTemplate } from 'widgets/templates'
import { SiteLayout } from '@/layouts/SiteLayout'
import { JsonLd } from '@/components/JsonLd'
import { PageMeta } from '@/components/PageMeta'
import { listArticles, type IArticleListItem } from '@/services/endpoints/articles'
import {
  GUIDES_HUB,
  articlePath,
  guidesHubBreadcrumbs,
  hasIndexableArticles,
} from '@/utils/articlePages'
import { breadcrumbsLd } from '@/utils/jsonLd'

/**
 * Оглавление статей (`SEO_PLAN.md`, фаза 7): опубликованные статьи, новые
 * первыми, с датой и вводкой.
 *
 * Статика с ISR, как оглавление брендов; сохранение статьи в админке
 * пересобирает страницу сразу. Ссылка на неё стоит в подвале всегда (подвал
 * собирается без API), поэтому пустое оглавление честно говорит одной фразой,
 * что статьи будут здесь, и отдаёт `noindex, follow`: страница без единой
 * статьи поисковику не нужна. В индекс и в карту сайта оглавление идёт с
 * первой индексируемой статьёй (`hasIndexableArticles`) - тем же правилом, что
 * карта сайта, чтобы страница и карта не спорили.
 */

const REVALIDATE_SECONDS = 60

interface IGuidesPageProps {
  /** Пусто и при недоступном на сборке API: ISR подхватит позже, сборка не падает. */
  articles: IArticleListItem[]
}

/**
 * Пустой список вместо ошибки - только на сборке, где API может не быть.
 * При ISR ошибка пробрасывается, и Next.js продолжает отдавать последнюю
 * удачную версию: иначе один сбой API на минуту подменил бы оглавление со
 * статьями пустым с `noindex`, а адрес стоит в карте сайта.
 */
export const getStaticProps: GetStaticProps<IGuidesPageProps> = async () => {
  try {
    return { props: { articles: await listArticles() }, revalidate: REVALIDATE_SECONDS }
  } catch (error) {
    if (process.env.NEXT_PHASE !== PHASE_PRODUCTION_BUILD) {
      throw error
    }

    return { props: { articles: [] }, revalidate: REVALIDATE_SECONDS }
  }
}

const GuidesPage: React.FC<IGuidesPageProps> = ({ articles }) => {
  const breadcrumbs = guidesHubBreadcrumbs()

  return (
    <SiteLayout>
      <PageMeta
        title={GUIDES_HUB.title}
        description={GUIDES_HUB.description}
        path={GUIDES_HUB.path}
        isNoindex={!hasIndexableArticles(articles)}
      />

      <JsonLd data={breadcrumbsLd(breadcrumbs)} />

      <CatalogTemplate
        title={GUIDES_HUB.name}
        banner={
          <Breadcrumbs
            items={breadcrumbs.slice(0, -1).map(item => ({
              label: item.name,
              link: { href: item.path },
            }))}
            current={GUIDES_HUB.name}
          />
        }
      >
        {articles.length > 0 ? (
          <ArticleIndex articles={articles} buildHref={article => articlePath(article.slug)} />
        ) : (
          <Text tone="secondary">{GUIDES_HUB.emptyText}</Text>
        )}
      </CatalogTemplate>
    </SiteLayout>
  )
}

export default GuidesPage
