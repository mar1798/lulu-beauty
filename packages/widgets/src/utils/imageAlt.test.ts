import { describe, expect, it } from 'vitest'
import type { IProduct, IProductImage, IProductVariant } from '../types'
import { productBrandedName, productImageAlt } from './imageAlt'

const variant = (patch: Partial<IProductVariant>): IProductVariant => ({
  id: 'v',
  volumeMl: null,
  shade: null,
  priceCents: 1000,
  inStock: true,
  ...patch,
})

type IAltProduct = Pick<IProduct, 'name' | 'brand' | 'brandInfo' | 'variants'>

const lipstick: IAltProduct = {
  name: 'Velvet Lipstick',
  brand: 'Lulu',
  brandInfo: { name: 'Lulu', slug: 'lulu', altNames: [] },
  variants: [variant({ id: 'a', shade: '01 Nude' }), variant({ id: 'b', shade: '05 Rose' })],
}

const foundation: IAltProduct = {
  name: 'Cover Foundation',
  brand: 'Lulu',
  variants: [
    variant({ id: 'a', volumeMl: 30, shade: '21' }),
    variant({ id: 'b', volumeMl: 50, shade: '21' }),
    variant({ id: 'c', volumeMl: 30, shade: '23' }),
  ],
}

const image = (patch: Partial<IProductImage> = {}): IProductImage => ({
  id: 'i',
  url: 'i.jpg',
  alt: null,
  sortOrder: 0,
  isPrimary: true,
  ...patch,
})

describe('подпись фото товара', () => {
  it('без меток - марка и название, а не описание', () => {
    expect(productImageAlt(lipstick, image())).toBe('Lulu Velvet Lipstick')
  })

  it('фото одного тона - с тоном', () => {
    expect(productImageAlt(lipstick, image({ shades: ['05 rose'] }))).toBe(
      'Lulu Velvet Lipstick, 05 Rose'
    )
  })

  it('фото двух тонов - без уточнения', () => {
    expect(productImageAlt(lipstick, image({ shades: ['01 Nude', '05 Rose'] }))).toBe(
      'Lulu Velvet Lipstick'
    )
  })

  it('тон, который есть в двух объёмах, - не один вариант', () => {
    expect(productImageAlt(foundation, image({ shades: ['21'] }))).toBe('Lulu Cover Foundation')
  })

  it('метки, сошедшиеся на одном варианте, называют объём и тон', () => {
    expect(productImageAlt(foundation, image({ shades: ['21'], volumesMl: [50] }))).toBe(
      'Lulu Cover Foundation, 50 мл, 21'
    )
  })

  it('фото одного объёма - с объёмом', () => {
    const serum: IAltProduct = {
      name: 'Serum',
      brand: 'Lulu',
      variants: [variant({ id: 'a', volumeMl: 30 }), variant({ id: 'b', volumeMl: 50 })],
    }

    expect(productImageAlt(serum, image({ volumesMl: [50] }))).toBe('Lulu Serum, 50 мл')
  })

  it('подпись владельца побеждает формулу', () => {
    expect(
      productImageAlt(lipstick, image({ alt: '  Текстура на руке ', shades: ['05 Rose'] }))
    ).toBe('Текстура на руке')
  })

  it('марку не повторяет, если название с неё начинается', () => {
    expect(productBrandedName({ name: 'Lulu Serum', brand: 'lulu' })).toBe('Lulu Serum')
    expect(productBrandedName({ name: 'Serum', brand: null })).toBe('Serum')
  })
})
