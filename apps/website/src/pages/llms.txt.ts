import type { GetServerSideProps } from 'next'
import { listBrandPages, type IBrandListItem } from '@/services/endpoints/catalog'
import { listArticles, type IArticleListItem } from '@/services/endpoints/articles'
import { telegramBotHandle, telegramBotUrl } from '@/utils/contacts'
import { buildLlmsTxt, type ILlmsBot } from '@/utils/llmsTxt'
import { publicConfig } from '@/сonfig'

/**
 * `/llms.txt` (`SEO_PLAN.md`, 9.5) - короткий Markdown о магазине для ИИ-систем:
 * кто мы, куда доставляем, как заказать и оплатить, ссылки на главные страницы.
 *
 * Маршрут по образцу `sitemap.xml.ts`, а не файл в `public/`: текст собирается
 * из тех же констант, что и справочные страницы (`utils/shopFacts.ts`), и из
 * `NEXT_PUBLIC_SITE_URL`, поэтому разойтись с сайтом не может. Компонент -
 * формальность: ответ дописан в `res` и закрыт до рендера.
 *
 * Бренды и статьи - добавка: их отказ файл не роняет (в отличие от карты
 * сайта, которой без каталога нечего сказать), он просто выходит без этих
 * разделов. Сборка - `utils/llmsTxt.ts`.
 */

/** Как у карты сайта: час на краю, сутки отдаём устаревшее, пока пересобирается. */
const CACHE_CONTROL = 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400'

async function safely<T>(load: () => Promise<T[]>): Promise<T[]> {
  try {
    return await load()
  } catch {
    return []
  }
}

function shopBot(): ILlmsBot | null {
  const url = telegramBotUrl()
  const handle = telegramBotHandle()

  return url === null || handle === null ? null : { url, handle }
}

export const getServerSideProps: GetServerSideProps = async ({ res }) => {
  const [brands, articles] = await Promise.all([
    safely<IBrandListItem>(listBrandPages),
    safely<IArticleListItem>(listArticles),
  ])

  // `text/plain`, а не `text/markdown`: так файл отдают и читают все, кто
  // следует соглашению, и браузер показывает его текстом, а не скачивает.
  res.setHeader('Content-Type', 'text/plain; charset=utf-8')
  res.setHeader('Cache-Control', CACHE_CONTROL)
  res.end(buildLlmsTxt({ siteUrl: publicConfig('siteUrl'), bot: shopBot(), brands, articles }))

  return { props: {} }
}

/** Ответ уже закрыт в `getServerSideProps` - рендерить нечего. */
const LlmsTxtPage = (): null => null

export default LlmsTxtPage
