import { describe, expect, it } from 'vitest'
import { productAltNames } from './altNames'

const brandInfo = { name: 'B:Lab', slug: 'b-lab', altNames: ['Б Лаб', 'Би Лаб'] }

describe('productAltNames', () => {
  it('ставит написания бренда перед написаниями товара', () => {
    expect(productAltNames({ brandInfo, altNames: ['тонер 9:1'] })).toEqual([
      'Б Лаб',
      'Би Лаб',
      'тонер 9:1',
    ])
  })

  it('без написаний список пуст', () => {
    expect(productAltNames({ brandInfo: null, altNames: [] })).toEqual([])
    expect(productAltNames({ brandInfo: { ...brandInfo, altNames: [] } })).toEqual([])
  })

  it('не повторяет одно написание дважды', () => {
    expect(productAltNames({ brandInfo, altNames: ['би лаб', 'тонер'] })).toEqual([
      'Б Лаб',
      'Би Лаб',
      'тонер',
    ])
  })
})
