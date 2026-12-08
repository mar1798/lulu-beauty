import { publicConfig } from '@/сonfig'

/**
 * Публичные контакты магазина. Свой мессенджер на сайте есть только у бота,
 * поэтому написать владельцу можно лишь снаружи — адрес держится одной
 * константой, чтобы подвал, FAQ и «Контакты» не разъехались.
 *
 * Телефона здесь нет и не будет: на сайте его не публикуют (`SEO_PLAN.md`,
 * факты владельца фазы 5), подтверждение заявки приходит в Telegram.
 */
export const INSTAGRAM_URL = 'https://www.instagram.com/sululu_kg'

/** То же имя, каким его видит человек в Instagram, — для подписи ссылки. */
export const INSTAGRAM_HANDLE = '@sululu_kg'

/**
 * Чистая ссылка на бота (`https://t.me/<username>`, без `?start=`) или `null`,
 * когда имя бота не задано (локальная сборка без переменной окружения): ссылка
 * в никуда хуже её отсутствия.
 */
export function telegramBotUrl(): string | null {
  const username = publicConfig('telegramBotUsername')

  return username === '' ? null : `https://t.me/${username}`
}

/** Имя бота с `@` для подписи ссылки или `null` — см. `telegramBotUrl`. */
export function telegramBotHandle(): string | null {
  const username = publicConfig('telegramBotUsername')

  return username === '' ? null : `@${username}`
}
