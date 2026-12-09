import Script from 'next/script'
import { useRouter } from 'next/router'
import type React from 'react'
import { useEffect, useRef } from 'react'
import { publicConfig } from '@/сonfig'
import {
  GTAG_CONFIG,
  gtagScriptUrl,
  isAdminPath,
  normalizeMeasurementId,
  pageLocation,
  pagePath,
  shouldLoadAnalytics,
} from '@/utils/analytics'

declare global {
  interface Window {
    dataLayer?: unknown[]
    gtag?: (...args: unknown[]) => void
  }
}

/** `null` - переменная не задана или не похожа на `G-...`: компонент ничего не делает. */
const MEASUREMENT_ID = normalizeMeasurementId(publicConfig('gaMeasurementId'))

/**
 * Очередь `dataLayer` и функция `gtag` - ровно как в фрагменте Google, но без
 * inline-скрипта: её заводит сам компонент, до загрузки `gtag.js`. Вызовы копятся в
 * очереди и уходят, когда библиотека догрузится.
 *
 * `gtag.js` ждёт в очереди именно объект `arguments`, а не массив: массив он примет
 * за команду `dataLayer` другого формата и молча проигнорирует.
 */
const ensureGtag = (measurementId: string): ((...args: unknown[]) => void) => {
  if (window.gtag === undefined) {
    window.dataLayer = window.dataLayer ?? []
    const dataLayer = window.dataLayer
    window.gtag = function gtag(): void {
      // eslint-disable-next-line prefer-rest-params
      dataLayer.push(arguments)
    }
    window.gtag('js', new Date())
    window.gtag('config', measurementId, GTAG_CONFIG)
  }

  return window.gtag
}

/**
 * Google Analytics 4 на публичных страницах (`SEO_PLAN.md`, 9.6). Ничего не рисует,
 * кроме тега `gtag.js`; живёт в `_app`, потому что переходы внутри сайта клиентские.
 *
 * **Просмотры.** Pages Router меняет страницу без перезагрузки, поэтому просмотр
 * отправляется сам: на первом адресе и на каждом `routeChangeComplete`, но только
 * когда сменился **путь**. Фильтры, поиск и объём на карточке живут в query
 * (`useQueryParams`), и каждый их шаг иначе считался бы новым просмотром. Отсюда же
 * требование к настройке потока в GA: «Page changes based on browser history events»
 * в Enhanced measurement выключается, иначе каждый переход посчитается дважды
 * (`docs/seo.md`, «Measurement»).
 *
 * **Админка.** На `/admin/*` тег не ставится, а если библиотека уже загружена
 * (владелец пришёл в админку с публичной страницы), просмотры не отправляются и
 * поднимается штатный выключатель `window['ga-disable-G-...']` - чтобы и
 * автоматические события Enhanced measurement оттуда не уходили.
 *
 * **`lazyOnload`, а не `afterInteractive`.** Библиотека весит под сотню килобайт и
 * грузится, когда браузер освободится после `load`, - она не спорит за сеть и
 * основной поток с фотографией товара (LCP) и гидрацией. Просмотры, накопленные до
 * этого, ждут в очереди `dataLayer`. Цена - не будет посчитан тот, кто ушёл раньше,
 * чем страница загрузилась целиком.
 */
export const Analytics: React.FC = () => {
  const router = useRouter()
  const lastPath = useRef<string | null>(null)
  const lastLocation = useRef<string | null>(null)

  useEffect(() => {
    if (MEASUREMENT_ID === null) return
    const measurementId = MEASUREMENT_ID

    const track = (url: string): void => {
      const admin = isAdminPath(url)
      ;(window as unknown as Record<string, unknown>)[`ga-disable-${measurementId}`] = admin
      if (admin) {
        // Возврат из админки на ту же страницу - новый просмотр.
        lastPath.current = null
        return
      }

      const path = pagePath(url)
      if (path === lastPath.current) return
      lastPath.current = path

      const location = pageLocation(window.location.origin, url)
      ensureGtag(measurementId)('event', 'page_view', {
        page_location: location,
        // Заголовок - явно: иначе `gtag.js` возьмёт `document.title` в момент, когда
        // разберёт очередь, и при `lazyOnload` все просмотры до загрузки библиотеки
        // получили бы заголовок последней страницы.
        page_title: document.title,
        // Первый просмотр GA берёт `document.referrer` сам - по нему и определяется
        // источник визита (поиск, ИИ-чат). Дальше предыдущая страница - своя.
        ...(lastLocation.current === null ? {} : { page_referrer: lastLocation.current }),
      })
      lastLocation.current = location
    }

    // Первый адрес - из `window.location`: у статической страницы `router.asPath`
    // до гидрации может прийти без query, а с ним и без `utm_*`.
    track(`${window.location.pathname}${window.location.search}`)

    // `routeChangeComplete` приходит раньше, чем `next/head` обновит `<title>` (он
    // делает это пакетно, в микрозадаче), - просмотр уходит следующей задачей, когда
    // заголовок уже новой страницы.
    const pending = new Set<number>()
    const onRouteChange = (url: string): void => {
      const timer = window.setTimeout(() => {
        pending.delete(timer)
        track(url)
      }, 0)
      pending.add(timer)
    }
    router.events.on('routeChangeComplete', onRouteChange)

    return () => {
      pending.forEach(timer => window.clearTimeout(timer))
      router.events.off('routeChangeComplete', onRouteChange)
    }
  }, [router.events])

  if (!shouldLoadAnalytics(MEASUREMENT_ID, router.pathname)) return null

  return <Script src={gtagScriptUrl(MEASUREMENT_ID)} strategy="lazyOnload" />
}
