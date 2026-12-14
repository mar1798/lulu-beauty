import { describe, expect, it } from 'vitest'
import { movableCartItems } from './movableCartItems'

describe('movableCartItems', () => {
  it('оставляет обычные товары и отбрасывает сертификаты', () => {
    const items = [
      { id: 'a', productFaceValueCents: null },
      { id: 'b', productFaceValueCents: 500_000 },
      { id: 'c' },
    ]

    expect(movableCartItems(items).map(item => item.id)).toEqual(['a', 'c'])
  })

  it('на одних сертификатах возвращает пустой список', () => {
    expect(movableCartItems([{ productFaceValueCents: 100_000 }])).toEqual([])
  })
})
