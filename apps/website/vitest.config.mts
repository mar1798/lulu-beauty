/// <reference types="vitest/config" />

import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

/**
 * Тесты сайта — хуки с логикой, которую типы не ловят (гонки SWR и т. п.).
 * Страницы и компоненты здесь не тестируются: вёрстка проверяется в
 * `widgets`, а сайт её только собирает.
 *
 * Кроме хуков проверяются статические файлы из `public/` (`robots.txt`,
 * `utils/robotsTxt.test.ts`): такой тест читает файл с диска и сам переключается
 * на окружение `node` первой строкой `// @vitest-environment node`.
 *
 * Единственный компонент с тестом - `components/Analytics.tsx`, и проверяется в нём не
 * вёрстка (её нет), а что уходит в `window.dataLayer` при переходах.
 */
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  /*
    Провайдеры контекстов — `.tsx`, а `tsconfig` сайта держит `jsx: preserve` для
    Next. Тестам их тоже надо собирать: перенос гостевой корзины живёт именно там
    (`contexts/guestMerge.test.ts`).
  */
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'jsdom',
  },
})
