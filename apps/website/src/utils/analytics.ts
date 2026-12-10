/**
 * Веб-аналитика: Google Analytics 4 (`SEO_PLAN.md`, задача 9.6) - чистая часть.
 *
 * Здесь только решения «считать ли этот адрес» и «что именно отправить»; сам
 * `gtag.js` и подписка на переходы - в `components/Analytics.tsx`. Модуль без
 * `window` и `next/*`, чтобы тест читал его без подмен.
 *
 * Правила:
 * - без идентификатора потока (`NEXT_PUBLIC_GA_MEASUREMENT_ID`) не грузится ничего;
 * - `/admin/*` не считается: это трафик владельца, он только испортил бы цифры;
 * - никаких персональных данных: ни `user_id`, ни Telegram-идентификатора, ни имени.
 *   Адрес страницы уходит без фрагмента - в нём Mini App приносит подписанные данные
 *   Telegram (`#tgWebAppData=...`, см. `utils/telegramMiniApp.ts`).
 */

/**
 * Идентификатор потока GA4 - `G-` и латиница с цифрами. Строгая проверка не ради
 * красоты: значение подставляется в адрес скрипта, и опечатка в repository variable
 * должна выключать аналитику, а не грузить `gtag/js?id=мусор`.
 */
const MEASUREMENT_ID_PATTERN = /^G-[A-Z0-9]{4,20}$/

/** Значение переменной окружения → идентификатор или `null`, если аналитика выключена. */
export const normalizeMeasurementId = (raw: string | undefined): string | null => {
  const value = (raw ?? '').trim().toUpperCase()

  return MEASUREMENT_ID_PATTERN.test(value) ? value : null
}

/** Путь без query-параметров и фрагмента: `/catalog?brand=x#top` → `/catalog`. */
export const pagePath = (url: string): string => {
  const end = url.search(/[?#]/)
  const path = end === -1 ? url : url.slice(0, end)

  return path === '' ? '/' : path
}

/**
 * Раздел владельца. Проверяется и шаблон маршрута (`/admin/products/[id]`), и
 * реальный адрес (`/admin/orders?status=...`), но не `/administration` - такого
 * маршрута нет, а совпадение по префиксу строки было бы ошибкой.
 */
export const isAdminPath = (url: string): boolean => {
  const path = pagePath(url)

  return path === '/admin' || path.startsWith('/admin/')
}

/** Грузить ли аналитику на этом адресе: идентификатор задан и это не админка. */
export const shouldLoadAnalytics = (
  measurementId: string | null,
  url: string
): measurementId is string => measurementId !== null && !isAdminPath(url)

/** Адрес `gtag.js` для потока. */
export const gtagScriptUrl = (measurementId: string): string =>
  `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`

/**
 * Параметры `gtag('config', ...)`.
 *
 * `send_page_view: false` - просмотры отправляет только `components/Analytics.tsx`,
 * по одному на смену пути. Иначе к ним добавился бы автоматический просмотр при
 * загрузке, и первая страница считалась бы дважды.
 *
 * Рекламные функции выключены здесь, а не только в интерфейсе GA: Google signals и
 * персонализация рекламы магазину не нужны, а политика (`pages/privacy.tsx`) обещает,
 * что их нет. IP-адреса GA4 не хранит сам, отдельного `anonymize_ip` у него нет.
 */
export const GTAG_CONFIG = {
  send_page_view: false,
  allow_google_signals: false,
  allow_ad_personalization_signals: false,
} as const

/** Адрес страницы для `page_location`: абсолютный, с query (по нему GA видит `utm_*`), без фрагмента. */
export const pageLocation = (origin: string, url: string): string => {
  const hash = url.indexOf('#')

  return `${origin}${hash === -1 ? url : url.slice(0, hash)}`
}
