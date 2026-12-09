import { nextApi } from '../api'

/**
 * Ревалидация публичных страниц после правки в админке.
 *
 * Адресат — не бэкенд, а собственная ручка Next (`pages/api/revalidate.ts`):
 * пересобрать статику может только тот сервер, который её отдаёт. Про то,
 * зачем это вообще нужно, написано там же.
 */

export interface IRevalidateResult {
  revalidated: string[]
  /** Адреса, которые пересобрать не удалось, — например ещё не сгенерированный товар. */
  failed: string[]
}

/** Главная и каталог: их меняет любая правка товара, категории или сбора. */
export const SHOWCASE_PATHS = ['/', '/catalog'] as const

/** Адрес страницы товара - один на весь сайт, его же ставят крошки и полки страницы товара. */
export { productPath } from '@/utils/productPages'

/** Оглавление брендов: его меняет любая правка справочника брендов. */
export const BRANDS_HUB_PATH = '/brands'

/** Страница бренда; после смены слага пересобирается и прежний адрес - он станет переадресацией. */
export const brandPagePath = (slug: string): string => `/brands/${slug}`

/** Оглавление статей: его меняет любое сохранение и удаление статьи. */
export const GUIDES_HUB_PATH = '/guides'

/** Страница статьи; после смены слага пересобирается и прежний адрес - он станет 404. */
export const articlePagePath = (slug: string): string => `/guides/${slug}`

/** Страница акции: её сохранение, включение и удаление пересобирают и её, и витрину с каруселью. */
export const promotionPath = (slug: string): string => `/promotions/${slug}`

const requestRevalidate = (paths: string[]): Promise<IRevalidateResult> =>
  nextApi.post('/revalidate', { body: { paths } })

/**
 * Попросить пересобрать страницы и забыть.
 *
 * Намеренно ничего не возвращает и никогда не бросает: сохранение уже прошло,
 * и падать тостом из-за витрины, которая и сама протухнет через минуту, значит
 * сообщать об ошибке там, где её нет. Осечка остаётся в консоли.
 */
export const refreshPublicPages = (...paths: (string | undefined | null)[]): void => {
  const wanted = paths.filter((path): path is string => typeof path === 'string' && path !== '')

  if (wanted.length === 0) {
    return
  }

  void requestRevalidate(wanted)
    .then(result => {
      if (result.failed.length > 0) {
        console.warn('Не пересобрались страницы:', result.failed.join(', '))
      }
    })
    .catch((cause: unknown) => {
      console.warn('Не удалось пересобрать публичные страницы', cause)
    })
}
