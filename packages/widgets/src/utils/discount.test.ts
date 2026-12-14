import { describe, expect, it } from 'vitest'
import {
  editedItemIds,
  formatDiscount,
  hasAnyDiscount,
  hasDiscountableItems,
  isCertificateItem,
  isCertificatesOnly,
  lostDiscounts,
} from './discount'

describe('formatDiscount', () => {
  it('называет скидку так, как её задали', () => {
    expect(formatDiscount('PERCENT', 15)).toBe('15%')
    expect(formatDiscount('AMOUNT', 50_000)).toMatch(/^500\sсом$/)
  })
})

describe('lostDiscounts', () => {
  const order = {
    discountKind: 'PERCENT' as const,
    discountValue: 10,
    items: [
      { id: 'a', productName: 'Крем', discountKind: 'AMOUNT' as const, discountValue: 50_000 },
      { id: 'b', productName: 'Тонер', discountKind: null, discountValue: null },
    ],
  }

  it('скидка на заявку снимается всегда, скидка строки — если правка её касается', () => {
    expect(lostDiscounts(order as never, [])).toEqual(['скидка 10% на всю заявку'])
    expect(lostDiscounts(order as never, ['a', 'b'])).toEqual([
      'скидка 10% на всю заявку',
      `скидка ${formatDiscount('AMOUNT', 50_000)} на «Крем»`,
    ])
  })
})

describe('editedItemIds', () => {
  it('убранные строки и строки с другим количеством', () => {
    const order = {
      items: [
        { id: 'a', quantity: 1 },
        { id: 'b', quantity: 2 },
        { id: 'c', quantity: 3 },
      ],
    }
    const lines = [
      { itemId: 'a', quantity: 1 },
      { itemId: 'b', quantity: 5 },
      { itemId: null, quantity: 1 },
    ]

    expect(editedItemIds(order as never, lines)).toEqual(['b', 'c'])
  })
})

describe('isCertificateItem', () => {
  it('сертификат - строка с номиналом', () => {
    expect(isCertificateItem({ productFaceValueCents: null })).toBe(false)
    expect(isCertificateItem({ productFaceValueCents: undefined })).toBe(false)
    expect(isCertificateItem({ productFaceValueCents: 300_000 })).toBe(true)
  })
})

describe('hasDiscountableItems', () => {
  const line = (faceValue: number | null): never => ({ productFaceValueCents: faceValue }) as never

  it('нужна хоть одна строка - не сертификат', () => {
    expect(hasDiscountableItems({ items: [] })).toBe(false)
    expect(hasDiscountableItems({ items: [line(1), line(2)] })).toBe(false)
    expect(hasDiscountableItems({ items: [line(1), line(null)] })).toBe(true)
  })
})

describe('hasAnyDiscount', () => {
  const item = (kind: 'PERCENT' | null): never => ({ discountKind: kind }) as never

  it('ищет скидку на заявке и на строках', () => {
    expect(hasAnyDiscount({ discountKind: null, items: [item(null)] })).toBe(false)
    expect(hasAnyDiscount({ discountKind: 'PERCENT', items: [item(null)] })).toBe(true)
    expect(hasAnyDiscount({ discountKind: null, items: [item(null), item('PERCENT')] })).toBe(true)
  })
})

describe('isCertificatesOnly', () => {
  const certificate = { productFaceValueCents: 500_000 }
  const goods = { productFaceValueCents: null }

  it('верно для заявки из одних сертификатов', () => {
    expect(isCertificatesOnly({ items: [certificate, certificate] } as never)).toBe(true)
  })

  it('неверно для смешанной, товарной и пустой заявки', () => {
    expect(isCertificatesOnly({ items: [certificate, goods] } as never)).toBe(false)
    expect(isCertificatesOnly({ items: [goods] } as never)).toBe(false)
    expect(isCertificatesOnly({ items: [] } as never)).toBe(false)
  })
})
