import { describe, expect, it } from 'vitest'
import { hasEnoughArticleLinks, parseArticleBody } from './articleBody'

describe('parseArticleBody', () => {
  it('пустой текст - ни одного блока', () => {
    expect(parseArticleBody('')).toEqual([])
    expect(parseArticleBody(' \n\n \t\n')).toEqual([])
  })

  it('пустая строка делит абзацы, одиночный перенос - пробел', () => {
    expect(parseArticleBody('Первая строка\nвторая  строка\n\nВторой абзац')).toEqual([
      { kind: 'paragraph', text: 'Первая строка вторая строка' },
      { kind: 'paragraph', text: 'Второй абзац' },
    ])
  })

  it('«## » - подзаголовок, «- » - пункты одного списка', () => {
    expect(parseArticleBody('## Шаг первый\n- тонер\n- сыворотка\n\n- крем')).toEqual([
      { kind: 'heading', text: 'Шаг первый' },
      { kind: 'list', items: ['тонер', 'сыворотка'] },
      { kind: 'list', items: ['крем'] },
    ])
  })

  it('подзаголовок и список прерывают абзац без пустой строки', () => {
    expect(parseArticleBody('Вступление\n## Итог\nТекст\n- пункт\nПосле списка')).toEqual([
      { kind: 'paragraph', text: 'Вступление' },
      { kind: 'heading', text: 'Итог' },
      { kind: 'paragraph', text: 'Текст' },
      { kind: 'list', items: ['пункт'] },
      { kind: 'paragraph', text: 'После списка' },
    ])
  })

  it('без пробела после знака это обычный текст, пустой маркер не даёт блока', () => {
    expect(parseArticleBody('##без пробела\n-5 градусов\n## \n- ')).toEqual([
      { kind: 'paragraph', text: '##без пробела -5 градусов' },
    ])
  })

  it('HTML остаётся текстом - разбор ничего не исполняет и не вырезает', () => {
    expect(parseArticleBody('<script>alert(1)</script>')).toEqual([
      { kind: 'paragraph', text: '<script>alert(1)</script>' },
    ])
  })

  it('понимает переносы Windows', () => {
    expect(parseArticleBody('А\r\n\r\nБ')).toEqual([
      { kind: 'paragraph', text: 'А' },
      { kind: 'paragraph', text: 'Б' },
    ])
  })

  it('третий уровень заголовка не придуман: «### » - это «## » с решёткой в тексте', () => {
    expect(parseArticleBody('### Заголовок')).toEqual([
      { kind: 'paragraph', text: '### Заголовок' },
    ])
  })
})

describe('hasEnoughArticleLinks', () => {
  it('нужно минимум два товара и одна категория', () => {
    expect(hasEnoughArticleLinks(2, 1)).toBe(true)
    expect(hasEnoughArticleLinks(5, 3)).toBe(true)
    expect(hasEnoughArticleLinks(1, 1)).toBe(false)
    expect(hasEnoughArticleLinks(2, 0)).toBe(false)
  })
})
