import { describe, expect, it } from 'vitest'
import { productAltNames, productAltNamesLine } from './altNames'

const brandInfo = { name: 'B:Lab', slug: 'b-lab', altNames: ['Б Лаб', 'Би Лаб'] }

describe('productAltNamesLine', () => {
  it('ставит написания бренда перед написаниями товара', () => {
    expect(productAltNamesLine({ brandInfo, altNames: ['тонер 9:1'] })).toBe(
      'Б Лаб / Би Лаб / тонер 9:1'
    )
  })

  it('без написаний строки нет', () => {
    expect(productAltNamesLine({ brandInfo: null, altNames: [] })).toBeNull()
    expect(productAltNamesLine({ brandInfo: { ...brandInfo, altNames: [] } })).toBeNull()
  })

  it('не повторяет одно написание дважды', () => {
    expect(productAltNames({ brandInfo, altNames: ['би лаб', 'тонер'] })).toEqual([
      'Б Лаб',
      'Би Лаб',
      'тонер',
    ])
  })
})
