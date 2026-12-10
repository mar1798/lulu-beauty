import { describe, expect, it } from 'vitest'
import {
  asSentence,
  BARCODE_CHECK,
  BRAND_PURCHASE_FACTS,
  PURCHASE_FACTS,
  RETURN_DAYS,
} from './shopFacts'

const text = PURCHASE_FACTS.map(fact => `${fact.label} ${fact.value}`).join('\n')

describe('«Коротко о покупке»', () => {
  it('три-четыре строки, каждая ведёт на свой раздел справки', () => {
    expect(PURCHASE_FACTS.length).toBeGreaterThanOrEqual(3)
    expect(PURCHASE_FACTS.length).toBeLessThanOrEqual(4)
    expect(PURCHASE_FACTS.map(fact => fact.link.href)).toEqual([
      '/delivery',
      '/delivery#payment',
      '/about#cycle',
      '/about#barcode',
    ])
  })

  it('говорит то, о чём спрашивают: куда, срок, стоимость, способы оплаты', () => {
    expect(text).toContain('Казахстан')
    expect(text).toContain('до 5 рабочих дней от закрытия сбора')
    expect(text).toContain('обговаривается отдельно')
    expect(text).toContain('О!Деньги, Бакай Банк, MBank, Simbank')
    expect(text).toContain('после подтверждения заявки')
  })

  it('возврат виден на карточке - его же говорит разметка MerchantReturnPolicy', () => {
    expect(RETURN_DAYS).toBe(3)
    expect(text).toContain(
      'возврат - только при браке, сообщите о нём в течение 3 дней после получения'
    )
    expect(PURCHASE_FACTS[0].link.href).toBe('/delivery')
  })

  it('не обещает того, чего нет в фактах владельца', () => {
    // Цены доставки нет, телефона нет, «быстрая» без цифр запрещена, а
    // «из Кореи» на карточке читалось бы как утверждение о любой марке.
    expect(text).not.toMatch(/сом|быстр|звон|телефон|Коре|самые низкие|дешевле|закупки/iu)
    expect(text).not.toMatch(/\+?\d{3}[\s-]?\d{3}/u)
  })

  it('в строках короткий дефис, а не длинное тире', () => {
    expect(text).not.toContain('—')
  })
})

describe('asSentence', () => {
  it('делает из фрагмента предложение', () => {
    expect(asSentence(BARCODE_CHECK)).toBe(
      'По штрихкоду на упаковке можно проверить производителя и страну.'
    )
  })
})

describe('«Коротко о покупке» на странице бренда', () => {
  const brandText = BRAND_PURCHASE_FACTS.map(fact => `${fact.label} ${fact.value}`).join('\n')

  it('сбор, цены, доставка и оплата - каждая строка ведёт в справку', () => {
    expect(BRAND_PURCHASE_FACTS.map(fact => fact.link.href)).toEqual([
      '/about#cycle',
      '/about#prices',
      '/delivery',
      '/delivery#payment',
    ])
    expect(brandText).toContain('сбор')
    expect(brandText).toContain('выгодные')
    expect(brandText).toContain('Казахстан')
  })

  it('цены без сравнений и без происхождения марки', () => {
    expect(brandText).not.toMatch(
      /дешевле|самые низкие|без наценки|по цен[еа] закупки|Коре|сом|телефон|звон/iu
    )
    expect(brandText).not.toContain('—')
  })
})
