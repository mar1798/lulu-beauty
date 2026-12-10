// @vitest-environment node

import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

/**
 * Заголовки безопасности из `next.config.js`. Проверяется не вся политика, а то, что
 * ломается молча: чужой скрипт без своего хоста в CSP не падает в сборке, а только
 * шлёт нарушения из браузера посетителя (docs/frontend.md, «`next.config.js`»).
 *
 * Окружение `node`: конфиг - CommonJS-модуль сборки, в `jsdom` ему делать нечего.
 */

interface IHeader {
  key: string
  value: string
}

interface INextConfig {
  headers: () => Promise<Array<{ source: string; headers: IHeader[] }>>
}

const require = createRequire(import.meta.url)

const loadHeaders = async (): Promise<IHeader[]> => {
  const exported = require('../../next.config.js') as
    INextConfig | ((phase: string, options: { defaultConfig: object }) => INextConfig)
  const config =
    typeof exported === 'function'
      ? exported('phase-production-build', { defaultConfig: {} })
      : exported
  const [rule] = await config.headers()

  return rule.headers
}

/** Директивы политики: `script-src` → список источников. */
const directives = (policy: string): Map<string, string[]> =>
  new Map(
    policy
      .split(';')
      .map(part => part.trim().split(/\s+/))
      .filter(tokens => tokens[0] !== '')
      .map(([name, ...sources]) => [name, sources])
  )

const header = (headers: IHeader[], key: string): string => {
  const found = headers.find(item => item.key === key)
  if (found === undefined) throw new Error(`нет заголовка ${key}`)

  return found.value
}

describe('CSP и Google Analytics 4', () => {
  it('отчётная политика пропускает gtag.js и хиты GA4', async () => {
    const policy = directives(header(await loadHeaders(), 'Content-Security-Policy-Report-Only'))

    expect(policy.get('script-src')).toContain('https://www.googletagmanager.com')
    expect(policy.get('img-src')).toEqual(
      expect.arrayContaining(['https://www.googletagmanager.com', 'https://*.google-analytics.com'])
    )
    expect(policy.get('connect-src')).toEqual(
      expect.arrayContaining([
        'https://www.googletagmanager.com',
        'https://*.google-analytics.com',
        'https://*.analytics.google.com',
      ])
    )
  })

  it('рекламных хостов Google в политике нет', async () => {
    const policy = header(await loadHeaders(), 'Content-Security-Policy-Report-Only')

    expect(policy).not.toContain('doubleclick.net')
    expect(policy).not.toContain('googlesyndication.com')
  })

  it('Referrer-Policy не обрезает источник у входящих переходов', async () => {
    // Политика управляет только тем, что сайт отдаёт **наружу**. Переход из ChatGPT
    // или Perplexity несёт их собственный реферер, и GA4 видит его как есть.
    expect(header(await loadHeaders(), 'Referrer-Policy')).toBe('strict-origin-when-cross-origin')
  })
})
