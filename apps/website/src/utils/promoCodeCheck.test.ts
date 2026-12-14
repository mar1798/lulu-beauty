import { describe, expect, it } from 'vitest'
import type { ICartPromotions, IPromoCodeCheck } from 'widgets/types'
import {
  checkedCode,
  checkoutAmounts,
  isCertificateCheck,
  isCertificateShaped,
  isPromoCheck,
} from './promoCodeCheck'

const promotions = (payableCents: number, discountCents = 0): ICartPromotions => ({
  applied: [],
  hints: [],
  gifts: [],
  itemsDiscountCents: 0,
  orderDiscountCents: discountCents,
  discountCents,
  payableCents,
})

const promoCheck = (discountCents = 10_000): IPromoCodeCheck => ({
  kind: 'PROMO_CODE',
  certificate: null,
  code: {
    id: 'p1',
    code: 'K7M2XQ9R',
    status: 'ACTIVE',
    conditions: [],
    rewards: [],
    validFrom: '2026-01-01T00:00:00Z',
    expiresAt: null,
  },
  discountCents,
  gifts: [],
  cartTotalCents: 100_000,
  payableCents: 100_000 - discountCents,
  promotions: promotions(100_000 - discountCents, discountCents),
})

const certificateCheck = (amountCents: number): IPromoCodeCheck => ({
  kind: 'CERTIFICATE',
  certificate: { code: 'GIFT-ABCD-EFGH', amountCents, validUntil: '2027-03-01T00:00:00Z' },
  code: null,
  discountCents: 0,
  gifts: [],
  cartTotalCents: 100_000,
  payableCents: 100_000,
  promotions: promotions(100_000),
})

describe('сужение ответа проверки по kind', () => {
  it('промокод и сертификат различаются и не путаются', () => {
    expect(isPromoCheck(promoCheck())).toBe(true)
    expect(isCertificateCheck(promoCheck())).toBe(false)
    expect(isCertificateCheck(certificateCheck(5_000))).toBe(true)
    expect(isPromoCheck(certificateCheck(5_000))).toBe(false)
  })

  it('kind без своего поля не проходит: промокод с code null - не промокод', () => {
    expect(isPromoCheck({ ...promoCheck(), code: null })).toBe(false)
    expect(isCertificateCheck({ ...certificateCheck(1), certificate: null })).toBe(false)
  })

  it('checkedCode берёт строку из того поля, которое заполнено', () => {
    expect(checkedCode(promoCheck())).toBe('K7M2XQ9R')
    expect(checkedCode(certificateCheck(1))).toBe('GIFT-ABCD-EFGH')
    expect(checkedCode(null)).toBeNull()
  })
})

describe('isCertificateShaped', () => {
  it.each([
    'GIFT-ABCD-EFGH',
    'giftabcdefgh',
    ' gift abcd efgh ',
    'GIFT.ABCD.EFGH',
    'ＧＩＦＴ-ABCD-EFGH',
  ])('%s - сертификат', input => {
    expect(isCertificateShaped(input)).toBe(true)
  })

  it.each([
    'K7M2XQ9R',
    'GIFT',
    'GIFT-ABCD',
    'GIFT-ABCD-EFGH-J',
    '',
    'ABCD-EFGH-IJKL',
    'GIFTSALE2010',
    'GIFT-ABCD-EFG0',
  ])('%s - не сертификат', input => {
    expect(isCertificateShaped(input)).toBe(false)
  })
})

describe('checkoutAmounts', () => {
  const cartPromotions = promotions(90_000, 10_000)

  it('без сертификата суммы - акции корзины или принятого кода, «к переводу» = к оплате', () => {
    expect(checkoutAmounts(100_000, cartPromotions, null, null)).toEqual({
      promotions: cartPromotions,
      certificateCents: 0,
      transferCents: 90_000,
    })

    const promo = promoCheck(20_000)

    if (!isPromoCheck(promo)) throw new Error('не промокод')

    expect(checkoutAmounts(100_000, cartPromotions, promo, null).transferCents).toBe(80_000)
  })

  it('сертификат меньше суммы: платит свою сумму, остаток переводят, акций нет', () => {
    const certificate = certificateCheck(30_000)

    if (!isCertificateCheck(certificate)) throw new Error('не сертификат')

    const result = checkoutAmounts(100_000, cartPromotions, null, certificate)

    expect(result.certificateCents).toBe(30_000)
    expect(result.transferCents).toBe(70_000)
    expect(result.promotions.applied).toEqual([])
    expect(result.promotions.discountCents).toBe(0)
    expect(result.promotions.payableCents).toBe(100_000)
  })

  it('сертификат больше суммы: платит всю, переводить нечего', () => {
    const certificate = certificateCheck(500_000)

    if (!isCertificateCheck(certificate)) throw new Error('не сертификат')

    const result = checkoutAmounts(100_000, cartPromotions, null, certificate)

    expect(result.certificateCents).toBe(100_000)
    expect(result.transferCents).toBe(0)
  })

  it('промокод остаётся рядом с сертификатом: его скидка снимается до сертификата', () => {
    const certificate = certificateCheck(50_000)
    const promo = promoCheck(20_000)

    if (!isCertificateCheck(certificate) || !isPromoCheck(promo)) throw new Error('не те виды')

    const result = checkoutAmounts(100_000, cartPromotions, promo, certificate)

    expect(result.promotions.discountCents).toBe(20_000)
    expect(result.promotions.payableCents).toBe(80_000)
    expect(result.certificateCents).toBe(50_000)
    expect(result.transferCents).toBe(30_000)
  })
})
