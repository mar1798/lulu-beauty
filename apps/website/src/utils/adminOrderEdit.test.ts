import { describe, expect, it } from 'vitest'
import type { IAdminOrder, IOrderItem } from 'widgets/types'
import { editRequestItems, isFrozenItem, linesOf } from './adminOrderEdit'

const item = (id: string, faceValueCents: number | null, quantity = 2): IOrderItem =>
  ({
    id,
    variantId: `v-${id}`,
    productName: id,
    productSlug: id,
    productImageUrl: null,
    productBrand: null,
    productVolumeMl: null,
    productFaceValueCents: faceValueCents,
    productPriceCents: 1000,
    quantity,
  }) as unknown as IOrderItem

const order = (paidAt: string | null): IAdminOrder =>
  ({ paidAt, items: [item('goods', null), item('cert', 300_000)] }) as unknown as IAdminOrder

describe('adminOrderEdit', () => {
  it('замораживает только сертификат оплаченной заявки', () => {
    const paid = order('2026-12-01T00:00:00Z')

    expect(paid.items.map(line => isFrozenItem(paid, line))).toEqual([false, true])
    expect(linesOf(paid).map(line => line.isFrozen)).toEqual([undefined, true])
    expect(linesOf(order(null)).map(line => line.isFrozen)).toEqual([undefined, undefined])
  })

  it('замороженная строка уходит с исходным количеством', () => {
    const paid = order('2026-12-01T00:00:00Z')
    const lines = linesOf(paid).map(line =>
      line.isFrozen === true ? line : { ...line, quantity: 5 }
    )

    expect(editRequestItems(paid, lines)).toEqual([
      { itemId: 'goods', quantity: 5 },
      { itemId: 'cert', quantity: 2 },
    ])
  })

  it('у неоплаченной заявки отправляет черновик как есть', () => {
    const unpaid = order(null)
    const lines = linesOf(unpaid).map(line => ({ ...line, quantity: 5 }))

    expect(editRequestItems(unpaid, lines)).toEqual([
      { itemId: 'goods', quantity: 5 },
      { itemId: 'cert', quantity: 5 },
    ])
  })
})
