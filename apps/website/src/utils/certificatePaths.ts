/**
 * Адрес и название страницы сертификатов - отдельным модулем без зависимостей:
 * карта сайта и `llms.txt` читают только их, а `certificatePages.ts` тянет
 * виджеты (стили), которых нет в тестах чистых сборщиков.
 */
export const CERTIFICATES_PATH = '/certificates'
export const CERTIFICATES_NAME = 'Подарочные сертификаты'

/** Ссылка на сертификаты в подвале. Включается в релизе, который включает GIFT_CERTIFICATES_ON_SALE, вместе с GIFT_CERTIFICATES_ON_SALE на API: пока витрина выключена, /certificates отвечает 404. */
export const SHOW_CERTIFICATES_IN_NAV = false
