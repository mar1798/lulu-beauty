import { describe, expect, it, vi } from 'vitest'
import type { ICartPromotions, IOrder, IOrderItem } from 'widgets/types'
import { previewMyOrderEdit } from '@/services/endpoints/orders'
import {
  certificateLoss,
  checkoutCertificateLoss,
  discountLoss,
  linesOfVariants,
  lostPromotions,
  promotionLoss,
} from './useDiscountLossConfirm'

/*
  Контексты и `widgets/utils` тянут за собой компоненты widgets, а их этот
  конфиг не собирает (см. `vitest.config.ts`). Какие скидки снимутся, решает
  `lostDiscounts` — он проверен в widgets (`utils/discount.test.ts`); здесь его
  заменяет простая копия, и проверяется только текст предупреждения.
*/
vi.mock('widgets/contexts', () => ({ useConfirm: vi.fn() }))
vi.mock('@/services/endpoints/orders', () => ({ previewMyOrderEdit: vi.fn() }))
vi.mock('widgets/utils', () => {
  const label = (kind: string, value: number): string =>
    kind === 'PERCENT' ? `${value}%` : `${value / 100} сом`

  return {
    lostDiscounts: (order: IOrder, itemIds: readonly string[]): string[] => [
      ...(order.discountKind !== null && order.discountValue !== null
        ? [`скидка ${label(order.discountKind, order.discountValue)} на всю заявку`]
        : []),
      ...order.items
        .filter(item => itemIds.includes(item.id) && item.discountKind !== null)
        .map(
          item =>
            `скидка ${label(item.discountKind ?? '', item.discountValue ?? 0)} на «${item.productName}»`
        ),
    ],
  }
})

const NO_DISCOUNT = {
  discountKind: null,
  discountValue: null,
  discountNote: null,
  discountCents: 0,
} as const

const line = (id: string, name: string, overrides: Partial<IOrderItem> = {}): IOrderItem => ({
  id,
  productId: `product-${id}`,
  variantId: `variant-${id}`,
  productName: name,
  productSlug: name.toLowerCase(),
  productImageUrl: null,
  productPriceCents: 100_000,
  quantity: 1,
  lineTotalCents: 100_000,
  productBrand: null,
  productCategoryName: null,
  productVolumeMl: null,
  ...NO_DISCOUNT,
  ...overrides,
})

const order = (overrides: Partial<IOrder> = {}): IOrder => ({
  id: 'order',
  cycleId: 'cycle',
  status: 'PENDING',
  totalCents: 200_000,
  subtotalCents: 200_000,
  revision: 1,
  certificate: null,
  promotions: [],
  gifts: [],
  promoItemsDiscountCents: 0,
  promoOrderDiscountCents: 0,
  promoCode: null,
  issuedPromoCodes: [],
  ...NO_DISCOUNT,
  note: null,
  createdAt: '2026-11-01T00:00:00Z',
  items: [
    line('a', 'Balm'),
    line('b', 'Serum', { discountKind: 'AMOUNT', discountValue: 50_000, discountCents: 50_000 }),
  ],
  isEditable: true,
  isRestorable: false,
  isCancellable: true,
  pendingStage: 'COLLECTING',
  paidAt: null,
  ...overrides,
})

describe('discountLoss', () => {
  it('молчит, когда правка не трогает ни одной скидки', () => {
    expect(discountLoss(order(), ['a'])).toBeNull()
    expect(discountLoss(order(), [])).toBeNull()
  })

  it('предупреждает о скидке на всю заявку при любой правке', () => {
    const discounted = order({ discountKind: 'PERCENT', discountValue: 10 })

    expect(discountLoss(discounted, [])).toBe(
      'Скидка 10% на всю заявку будет снята - магазин давал её на прежний состав заявки'
    )
  })

  it('предупреждает о скидке строки, только если меняется эта строка', () => {
    expect(discountLoss(order(), ['b'])).toMatch(/^Скидка 500 сом на «Serum» будет снята/)
  })

  it('перечисляет обе скидки, когда снимаются обе', () => {
    const discounted = order({ discountKind: 'PERCENT', discountValue: 10 })

    expect(discountLoss(discounted, ['b'])).toMatch(
      /^Скидка 10% на всю заявку и скидка 500 сом на «Serum» будут сняты - магазин давал их/
    )
  })
})

describe('linesOfVariants', () => {
  it('находит строки, к которым прибавятся объёмы', () => {
    expect(linesOfVariants(order(), ['variant-b', 'variant-new'])).toEqual(['b'])
  })
})

describe('promotionLoss', () => {
  it('молчит, когда акции не теряются', () => {
    expect(promotionLoss([])).toBeNull()
  })

  it('называет одну акцию в единственном числе', () => {
    expect(promotionLoss([{ title: 'Весна' }])).toBe(
      'Акция «Весна» перестанет действовать - условия больше не выполняются'
    )
  })

  it('перечисляет несколько акций через запятую и «и»', () => {
    expect(promotionLoss([{ title: 'Весна' }, { title: 'Лето' }, { title: 'Осень' }])).toBe(
      'Акции «Весна», «Лето» и «Осень» перестанут действовать - условия больше не выполняются'
    )
  })
})

describe('lostPromotions', () => {
  const preview = vi.mocked(previewMyOrderEdit)
  const withPromotion = (): IOrder =>
    order({
      promotions: [
        {
          id: 'op',
          promotionId: 'p1',
          promoCodeId: null,
          isPromoCode: false,
          title: 'Весна',
          discountCents: 100,
        },
      ],
    })

  it('заявку без акций не спрашивает', async () => {
    preview.mockReset()

    expect(await lostPromotions(order(), [{ itemId: 'a', quantity: 0 }])).toEqual([])
    expect(preview).not.toHaveBeenCalled()
  })

  it('спрашивает сервер про каждую правку и объединяет потери по акции', async () => {
    preview.mockReset()
    preview
      .mockResolvedValueOnce({
        lostPromotions: [{ promotionId: 'p1', title: 'Весна' }],
        gainedPromotions: [],
        totalCents: 0,
      })
      .mockResolvedValueOnce({
        lostPromotions: [{ promotionId: 'p1', title: 'Весна' }],
        gainedPromotions: [],
        totalCents: 0,
      })

    const lost = await lostPromotions(withPromotion(), [
      { itemId: 'a', quantity: 0 },
      { variantId: 'variant-x', quantity: 1 },
    ])

    expect(preview).toHaveBeenCalledWith('order', 1, { itemId: 'a', quantity: 0 })
    expect(preview).toHaveBeenCalledWith('order', 1, { variantId: 'variant-x', quantity: 1 })
    expect(lost).toEqual([{ promotionId: 'p1', title: 'Весна' }])
  })

  it('осечка предпросмотра не мешает правке: предупреждения просто нет', async () => {
    preview.mockReset()
    preview.mockRejectedValue(new Error('network'))

    expect(await lostPromotions(withPromotion(), [{ itemId: 'a', quantity: 0 }])).toEqual([])
  })
})

describe('certificateLoss', () => {
  const held = (): IOrder =>
    order({
      promotions: [
        {
          id: 'op',
          promotionId: 'p1',
          promoCodeId: null,
          isPromoCode: false,
          title: 'Весна',
          discountCents: 100,
        },
      ],
      gifts: [
        {
          id: 'g',
          orderPromotionId: 'op',
          kind: 'PRODUCT',
          title: 'Тушь',
          imageUrl: null,
          productId: null,
          variantId: null,
          quantity: 1,
        },
      ],
    })

  it('молчит, когда терять нечего', () => {
    expect(certificateLoss(order({ items: [line('a', 'Balm')] }), [])).toBeNull()
  })

  it('называет акцию, её подарок и скидки владельца - на заявку и на любую строку', () => {
    const text = certificateLoss({ ...held(), discountKind: 'PERCENT', discountValue: 10 }, [
      { promotionId: 'p1', title: 'Весна' },
    ])

    expect(text).toBe(
      'Будут сняты: акция «Весна», подарок «Тушь», скидка 10% на всю заявку, ' +
        'скидка 500 сом на «Serum». С сертификатом акции и скидки не действуют, промокод останется'
    )
  })

  it('подарок акции, которая остаётся, не называет', () => {
    expect(certificateLoss({ ...held(), items: [line('a', 'Balm')] }, [])).toBeNull()
  })
})

describe('checkoutCertificateLoss', () => {
  const promotions = (): ICartPromotions => ({
    applied: [
      {
        promotionId: 'p1',
        slug: 'spring',
        title: 'Весна',
        discountCents: 100,
        gifts: [
          {
            kind: 'PRODUCT',
            title: 'Тушь',
            imageUrl: null,
            productId: null,
            variantId: null,
            quantity: 1,
          },
        ],
      },
    ],
    hints: [],
    gifts: [],
    itemsDiscountCents: 100,
    orderDiscountCents: 0,
    discountCents: 100,
    payableCents: 0,
  })

  it('молчит для корзины без акций', () => {
    expect(checkoutCertificateLoss({ ...promotions(), applied: [] })).toBeNull()
  })

  it('называет акцию и подарок', () => {
    expect(checkoutCertificateLoss(promotions())).toBe(
      'Не будут действовать: акция «Весна», подарок «Тушь». Заявка с сертификатом акций не получает, промокод останется'
    )
  })

  it('подарки акций называет независимо от промокода', () => {
    expect(checkoutCertificateLoss(promotions())).toBe(
      'Не будут действовать: акция «Весна», подарок «Тушь». Заявка с сертификатом акций не получает, промокод останется'
    )
  })
})

describe('lostPromotions для сертификата', () => {
  it('спрашивает сервер про certificateCode', async () => {
    const preview = vi.mocked(previewMyOrderEdit)

    preview.mockReset()
    preview.mockResolvedValue({
      lostPromotions: [{ promotionId: 'p1', title: 'Весна' }],
      gainedPromotions: [],
      totalCents: 0,
      certificateCents: 100,
    })

    const held = order({
      promotions: [
        {
          id: 'op',
          promotionId: 'p1',
          promoCodeId: null,
          isPromoCode: false,
          title: 'Весна',
          discountCents: 1,
        },
      ],
    })

    expect(await lostPromotions(held, [{ certificateCode: 'GIFT-AAAA-BBBB' }])).toEqual([
      { promotionId: 'p1', title: 'Весна' },
    ])
    expect(preview).toHaveBeenCalledWith('order', 1, { certificateCode: 'GIFT-AAAA-BBBB' })
  })
})
