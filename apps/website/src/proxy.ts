import { NextResponse, type NextRequest } from 'next/server'
import { legacyCategoryRedirectPath } from '@/utils/categoryPages'

/**
 * Прокси Next (бывший middleware): переадресует старые ссылки на категорию.
 *
 * `/catalog?category=<slug>` без других параметров - это ссылка на категорию из
 * времён до её страниц (`SEO_PLAN.md`, 3.1), и теперь она уходит на
 * `/catalog/category/<slug>` постоянным 308. Сервером, а не `canonical`,
 * подменённым скриптом: витрина статическая, параметр она видит только после
 * гидратации, и `canonical` в исходном HTML и в отрисованной странице
 * расходились бы - Google в таком случае волен взять любой из них.
 *
 * Фильтр витрины это не ломает: выбор категории в нём - неглубокий переход
 * (`shallow`, `hooks/useQueryParams.ts`), до сервера он не доходит, и прокси его
 * не видит. Видит прокси только вход по адресу - из поиска, закладки, старой
 * ссылки - и запросы данных (`/_next/data/...`) при обычном клиентском
 * переходе на такой адрес; их Next переадресует сам (`x-nextjs-redirect`).
 *
 * `next.config.js` `redirects()` здесь не годится: Next дописывает к адресу
 * назначения исходный query, и вышло бы `/catalog/category/<slug>?category=<slug>`.
 */
export const proxy = (request: NextRequest): NextResponse => {
  const target = legacyCategoryRedirectPath(request.nextUrl.searchParams)

  if (target === null) {
    return NextResponse.next()
  }

  const url = request.nextUrl.clone()

  url.pathname = target
  url.search = ''

  return NextResponse.redirect(url, 308)
}

/** Только витрина: остальным запросам прокси не нужен вовсе. */
export const config = {
  matcher: '/catalog',
}
