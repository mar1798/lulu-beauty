// @vitest-environment node

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * `public/robots.txt` — статический файл, логики в нём нет, но ошибиться в
 * группировке легко: бот, нашедший группу со своим именем, группу `*`
 * игнорирует (RFC 9309, 2.2.1). Тест разбирает файл по правилам RFC и
 * проверяет, что каждый названный ИИ-бот получает ровно те же запреты, что и
 * все остальные, и что публичные страницы для него открыты (SEO_PLAN.md, 9.1).
 *
 * Окружение `node`, а не `jsdom` из общего конфига: файл читается с диска, а в
 * `jsdom` `import.meta.url` не превращается в путь.
 */

const ROBOTS_PATH = fileURLToPath(new URL('../../public/robots.txt', import.meta.url))

/** Поисковые и «отвечающие» ИИ-боты — приводят переходы и цитаты. */
const SEARCH_BOTS = [
  'OAI-SearchBot',
  'ChatGPT-User',
  'PerplexityBot',
  'Perplexity-User',
  'Claude-SearchBot',
  'Claude-User',
  'Bingbot',
  'YandexBot',
]

/** Обучающие боты — пускаем, решение владельца 08.12.2026. */
const TRAINING_BOTS = ['GPTBot', 'ClaudeBot', 'Google-Extended', 'CCBot']

const EXPECTED_DISALLOW = [
  '/admin',
  '/api/',
  '/login',
  '/cart',
  '/checkout',
  '/account',
  '/orders',
  '/wishlist',
  '/promocodes',
]

const PUBLIC_PATHS = [
  '/',
  '/catalog',
  '/catalog/some-product',
  '/privacy',
  '/delivery',
  '/about',
  '/contacts',
  '/promotions/some-promo',
  '/brands',
  '/brands/b-lab',
  '/guides',
  '/guides/spf-kruglyy-god',
  '/catalog/category/tonery',
  '/sitemap.xml',
  '/llms.txt',
]

interface IRule {
  allow: boolean
  path: string
}

interface IGroup {
  agents: string[]
  rules: IRule[]
}

interface IRobots {
  groups: IGroup[]
  sitemaps: string[]
}

/** Разбор по RFC 9309: подряд идущие `user-agent` открывают одну группу. */
function parseRobots(text: string): IRobots {
  const groups: IGroup[] = []
  const sitemaps: string[] = []
  let current: IGroup | null = null
  let collectingAgents = false

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim()
    if (!line) continue
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const key = line.slice(0, colon).trim().toLowerCase()
    const value = line.slice(colon + 1).trim()

    if (key === 'user-agent') {
      if (!current || !collectingAgents) {
        current = { agents: [], rules: [] }
        groups.push(current)
      }
      current.agents.push(value.toLowerCase())
      collectingAgents = true
    } else if (key === 'allow' || key === 'disallow') {
      collectingAgents = false
      if (current && value) current.rules.push({ allow: key === 'allow', path: value })
    } else if (key === 'sitemap') {
      sitemaps.push(value)
    }
  }
  return { groups, sitemaps }
}

/** Правила для бота: все группы с его именем, а если таких нет — группа `*`. */
function rulesFor(robots: IRobots, token: string): IRule[] {
  const own = robots.groups.filter(g => g.agents.includes(token.toLowerCase()))
  const matched = own.length ? own : robots.groups.filter(g => g.agents.includes('*'))
  return matched.flatMap(g => g.rules)
}

/** Самое длинное совпадение побеждает, при равенстве — `allow` (RFC 9309, 2.2.2). */
function isAllowed(rules: IRule[], path: string): boolean {
  let best: IRule | null = null
  for (const rule of rules) {
    if (!path.startsWith(rule.path)) continue
    if (
      !best ||
      rule.path.length > best.path.length ||
      (rule.path.length === best.path.length && rule.allow)
    ) {
      best = rule
    }
  }
  return best ? best.allow : true
}

const robots = parseRobots(readFileSync(ROBOTS_PATH, 'utf8'))

describe('parseRobots', () => {
  it('отдельная группа бота отменяет для него группу `*`', () => {
    const parsed = parseRobots(
      'User-agent: *\nDisallow: /cart\n\nUser-agent: GPTBot\nDisallow: /x\n'
    )
    expect(rulesFor(parsed, 'GPTBot')).toEqual([{ allow: false, path: '/x' }])
    expect(rulesFor(parsed, 'Other')).toEqual([{ allow: false, path: '/cart' }])
  })

  it('несколько `User-agent` подряд - одна общая группа', () => {
    const parsed = parseRobots('User-agent: GPTBot\nUser-agent: *\nDisallow: /cart\n')
    expect(parsed.groups).toHaveLength(1)
    expect(rulesFor(parsed, 'gptbot')).toEqual([{ allow: false, path: '/cart' }])
  })
})

describe('robots.txt', () => {
  it('без шаблонов `*` и `$` в путях - разбор префиксами здесь честен', () => {
    for (const group of robots.groups) {
      for (const rule of group.rules) expect(rule.path).not.toMatch(/[*$]/)
    }
  })

  it('группа `*` закрывает служебные разделы', () => {
    expect(rulesFor(robots, 'SomeUnknownBot')).toEqual(
      EXPECTED_DISALLOW.map(path => ({ allow: false, path }))
    )
  })

  it.each([...SEARCH_BOTS, ...TRAINING_BOTS])('%s назван явно', bot => {
    expect(robots.groups.some(g => g.agents.includes(bot.toLowerCase()))).toBe(true)
  })

  it.each([...SEARCH_BOTS, ...TRAINING_BOTS])('%s получает те же запреты, что и `*`', bot => {
    expect(rulesFor(robots, bot)).toEqual(rulesFor(robots, '*'))
  })

  it.each([...SEARCH_BOTS, ...TRAINING_BOTS])('%s видит публичные страницы', bot => {
    const rules = rulesFor(robots, bot)
    for (const path of PUBLIC_PATHS) expect(isAllowed(rules, path), path).toBe(true)
    for (const path of EXPECTED_DISALLOW) expect(isAllowed(rules, path), path).toBe(false)
  })

  it('объявляет карту сайта абсолютным адресом прода', () => {
    expect(robots.sitemaps).toEqual(['https://sululu.store/sitemap.xml'])
  })
})
