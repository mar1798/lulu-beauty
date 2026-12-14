/**
 * Адрес и название страницы сертификатов - отдельным модулем без зависимостей:
 * карта сайта и `llms.txt` читают только их, а `certificatePages.ts` тянет
 * виджеты (стили), которых нет в тестах чистых сборщиков.
 */
export const CERTIFICATES_PATH = '/certificates'
export const CERTIFICATES_NAME = 'Подарочные сертификаты'
