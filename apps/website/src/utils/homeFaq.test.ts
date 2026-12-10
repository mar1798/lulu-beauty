import { describe, expect, it, vi } from 'vitest'
import { HOME_FAQ } from './homeFaq'
import { faqLd } from './jsonLd'

/* Баррели `widgets/*` тянут стили vanilla-extract - подмена та же, что в `jsonLd.test.ts`. */
vi.mock('widgets/atoms', () => ({
  formatPrice: (priceCents: number): string => `${priceCents / 100} сом`,
}))

vi.mock('widgets/utils', async () => ({
  ...(await vi.importActual<object>('../../../../packages/widgets/src/utils/variants')),
  ...(await vi.importActual<object>('../../../../packages/widgets/src/utils/volume')),
  ...(await vi.importActual<object>('../../../../packages/widgets/src/utils/gtin')),
}))

interface IQuestionNode {
  name: string
  acceptedAnswer: { text: string }
}

/** Ответ так, как его видит посетитель: `FaqAccordion` ставит подпись ссылки на место `{link}`. */
const visibleAnswer = (question: string): string => {
  const item = HOME_FAQ.find(entry => entry.question === question)

  if (item === undefined) {
    throw new Error(`нет вопроса «${question}»`)
  }

  return item.action === undefined ? item.answer : item.answer.replace('{link}', item.action.label)
}

const answers = HOME_FAQ.map(item => item.answer).join('\n')

describe('FAQ главной', () => {
  it('отвечает на вопросы из Search Console', () => {
    expect(HOME_FAQ.map(item => item.question)).toEqual(
      expect.arrayContaining([
        'Это оригинал?',
        'Сколько стоит доставка?',
        'Доставляете ли в Казахстан?',
        'Как оплатить?',
      ])
    )
  })

  it('вопросы не повторяются, а оплата - одним вопросом', () => {
    const questions = HOME_FAQ.map(item => item.question)

    expect(new Set(questions).size).toBe(questions.length)
    expect(questions).not.toContain('Почему нельзя оплатить на сайте?')
  })

  it('разметка FAQPage совпадает с видимыми ответами слово в слово', () => {
    const node = faqLd(HOME_FAQ)
    const entities = node.mainEntity as IQuestionNode[]

    expect(node['@type']).toBe('FAQPage')
    expect(entities.map(entity => entity.name)).toEqual(HOME_FAQ.map(item => item.question))

    for (const entity of entities) {
      expect(entity.acceptedAnswer.text).toBe(visibleAnswer(entity.name))
      expect(entity.acceptedAnswer.text).not.toContain('{link}')
    }
  })

  it('ответы - из фактов владельца', () => {
    expect(visibleAnswer('Это оригинал?')).toBe(
      'Товары корейских брендов приходят напрямую из Кореи. По штрихкоду на упаковке можно проверить производителя и страну. Подробнее - на странице «О магазине».'
    )
    expect(visibleAnswer('Сколько стоит доставка?')).toContain(
      'обговаривается отдельно и зависит от адреса'
    )
    expect(visibleAnswer('Сколько стоит доставка?')).toContain(
      'до 5 рабочих дней от закрытия сбора'
    )
    expect(visibleAnswer('Доставляете ли в Казахстан?')).toMatch(
      /^Да\. .*через доставщиков-посредников/u
    )
    expect(visibleAnswer('Как оплатить?')).toContain(
      'Переводом на карту: О!Деньги, Бакай Банк, MBank, Simbank.'
    )
    expect(visibleAnswer('Как оплатить?')).toContain('чек об оплате вы отправляете ему же')
  })

  it('о доставке говорят только вопросы о доставке', () => {
    // Иначе цена «с доставкой» спорила бы с «обговаривается отдельно».
    const deliveryQuestions = ['Сколько стоит доставка?', 'Доставляете ли в Казахстан?']

    for (const item of HOME_FAQ) {
      if (!deliveryQuestions.includes(item.question)) {
        expect(item.answer, item.question).not.toMatch(/доставк/iu)
      }
    }
  })

  it('ссылки ведут на справку о доставке и о магазине', () => {
    const hrefs = HOME_FAQ.map(item => item.action?.link.href)

    expect(hrefs).toEqual(
      expect.arrayContaining(['/delivery', '/delivery#payment', '/about#origin'])
    )
  })

  it('не говорит того, чего нет в фактах', () => {
    // Ни цены доставки, ни телефона, ни «обсуждается лично», ни обещания
    // вычислить подделку, ни ценовых сравнений.
    expect(answers).not.toMatch(
      /\d+\s*сом|телефон|звонка|лично|подделк|гарантир|самые низкие|дешевле|закупки|без наценки/iu
    )
    expect(answers).not.toContain('—')
  })
})
