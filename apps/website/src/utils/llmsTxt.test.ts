import { describe, expect, it } from 'vitest'
import { buildLlmsTxt, type ILlmsTxtInput } from './llmsTxt'

const SITE = 'https://sululu.store'

const BOT = { url: 'https://t.me/sululu_store_bot', handle: '@sululu_store_bot' }

const INPUT: ILlmsTxtInput = {
  siteUrl: SITE,
  bot: BOT,
  brands: [
    { name: 'B:Lab', slug: 'b-lab', hasDescription: true, productCount: 5 },
    // Без текста владельца - `noindex`, в файл не идёт.
    { name: 'Bioderma', slug: 'bioderma', hasDescription: false, productCount: 7 },
    // Один товар - тоже `noindex`.
    { name: 'Lumene', slug: 'lumene', hasDescription: true, productCount: 1 },
  ],
}

const text = buildLlmsTxt(INPUT)

/** Все адреса Markdown-ссылок `[подпись](адрес)`. */
const linkUrls = (markdown: string): string[] =>
  [...markdown.matchAll(/\]\(([^)]+)\)/gu)].map(match => match[1])

describe('llms.txt', () => {
  it('по соглашению: H1 с названием, затем сводка цитатой, затем разделы H2', () => {
    const lines = text.split('\n')

    expect(lines[0]).toBe('# Sululu')
    expect(lines[1]).toBe('')
    expect(lines[2]).toMatch(/^> Sululu - интернет-магазин косметики и ухода в Бишкеке\./u)
    expect(text.match(/^# /gmu)).toHaveLength(1)
    expect(text).toMatch(/^## Как заказать и оплатить$/mu)
    expect(text).toMatch(/^## Доставка и возврат$/mu)
    expect(text.endsWith('\n')).toBe(true)
  })

  it('говорит факты владельца: куда, срок, стоимость, оплата, возврат', () => {
    expect(text).toContain('Бишкек, регионы Кыргызстана и Казахстан')
    expect(text).toContain('до 5 рабочих дней от закрытия сбора')
    expect(text).toContain('обговаривается отдельно')
    expect(text).toContain('О!Деньги, Бакай Банк, MBank, Simbank')
    expect(text).toContain('только при браке, сообщите о нём в течение 3 дней после получения')
    expect(text).toContain('Чек отправляется боту')
    expect(text).toContain('выгодные')
  })

  it('«из Кореи» - только о корейских брендах', () => {
    const korea = text.split('\n').filter(line => /Коре/u.test(line))

    expect(korea).toContain('- Товары корейских брендов приходят напрямую из Кореи.')
    for (const line of korea)
      expect(line).toMatch(
        /[Кк]орейск\S* бренд\S* - напрямую из Кореи|корейских брендов приходят напрямую из Кореи/u
      )
  })

  it('не обещает того, чего нет в фактах владельца', () => {
    expect(text).not.toMatch(
      /сом\b|быстр|звон|телефон|самые низкие|дешевле|по цен\S* закупки|без наценки/iu
    )
    expect(text).not.toMatch(/\+?\d{3}[\s-]?\d{3}[\s-]?\d{3}/u)
  })

  it('короткий дефис, а не длинное тире', () => {
    expect(text).not.toContain('—')
    expect(text).not.toContain('–')
  })

  it('все ссылки абсолютные', () => {
    const urls = linkUrls(text)

    expect(urls.length).toBeGreaterThan(0)
    for (const url of urls) expect(url).toMatch(/^https:\/\//u)
  })

  it('ссылается на каталог, справку, бренды и контакты', () => {
    const urls = linkUrls(text)

    for (const path of ['/catalog', '/delivery', '/about', '/contacts', '/brands']) {
      expect(urls).toContain(`${SITE}${path}`)
    }
    expect(urls).toContain('https://www.instagram.com/sululu_kg')
    expect(urls).toContain(BOT.url)
  })

  it('из брендов - только индексируемые', () => {
    const urls = linkUrls(text)

    expect(urls).toContain(`${SITE}/brands/b-lab`)
    expect(urls).not.toContain(`${SITE}/brands/bioderma`)
    expect(urls).not.toContain(`${SITE}/brands/lumene`)
  })

  it('без API: без раздела брендов', () => {
    const bare = buildLlmsTxt({ ...INPUT, brands: [] })

    expect(bare).not.toMatch(/^## Бренды$/mu)
    expect(linkUrls(bare)).toContain(`${SITE}/brands`)
    expect(bare).toContain('Казахстан')
  })

  it('без имени бота - строки со ссылкой на него нет', () => {
    const noBot = buildLlmsTxt({ ...INPUT, bot: null })

    expect(noBot).not.toContain('t.me')
    expect(noBot).toContain('https://www.instagram.com/sululu_kg')
  })

  it('экранирует скобки в имени марки', () => {
    const odd = buildLlmsTxt({
      ...INPUT,
      brands: [{ name: 'A[b]c', slug: 'abc', hasDescription: true, productCount: 2 }],
    })

    expect(odd).toContain(`- [A\\[b\\]c](${SITE}/brands/abc)`)
  })
})

describe('llms.txt: сертификаты', () => {
  it('без витрины - ни строки, ни ссылки на /certificates', () => {
    expect(text).not.toContain('/certificates')
    expect(buildLlmsTxt({ ...INPUT, hasCertificates: false })).not.toContain('/certificates')
  })

  it('с витрины - одна строка с абсолютной ссылкой', () => {
    const withCertificates = buildLlmsTxt({ ...INPUT, hasCertificates: true })

    expect(withCertificates.match(/\/certificates/gu)).toHaveLength(1)
    expect(linkUrls(withCertificates)).toContain(`${SITE}/certificates`)
  })
})
