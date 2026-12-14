import type {
  ICartPromotions,
  ICertificateCheck,
  IOrderPromoCode,
  IPromoCodeCheck,
} from 'widgets/types'

/**
 * Единое поле принимает промокод и подарочный сертификат: ответ проверки говорит, что
 * ввели (`kind`), и каждый слот заявки хранит свой вид ответа. Типы ниже - сужение
 * `IPromoCodeCheck` по `kind`: у промокода `code` заполнен, у сертификата - `certificate`.
 */

export type IPromoCheck = IPromoCodeCheck & { kind: 'PROMO_CODE'; code: IOrderPromoCode }

export type ICertificateCodeCheck = IPromoCodeCheck & {
  kind: 'CERTIFICATE'
  certificate: ICertificateCheck
}

export const isPromoCheck = (check: IPromoCodeCheck): check is IPromoCheck =>
  check.kind === 'PROMO_CODE' && check.code !== null

export const isCertificateCheck = (check: IPromoCodeCheck): check is ICertificateCodeCheck =>
  check.kind === 'CERTIFICATE' && check.certificate !== null

/** Код принятого ответа: строка промокода или сертификата, `null` - у пустого слота. */
export const checkedCode = (check: IPromoCodeCheck | null): string | null =>
  check === null ? null : (check.certificate?.code ?? check.code?.code ?? null)

/** Кириллица, похожая на латиницу в коде: так же, как её читает сервер. */
const LOOKALIKES: Record<string, string> = {
  А: 'A',
  В: 'B',
  Е: 'E',
  К: 'K',
  М: 'M',
  Н: 'H',
  Р: 'P',
  С: 'C',
  Т: 'T',
  Х: 'X',
  У: 'Y',
}

const CERTIFICATE_BODY_LENGTH = 8
/** Алфавит тела кода сертификата на сервере (certificates/codes.py): без 0, O, 1, I. */
const CERTIFICATE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/**
 * Похоже ли введённое на код сертификата: префикс `GIFT` и ещё восемь знаков из алфавита
 * сертификатов (как у сервера: `GIFTSALE2010` - уже обычный промокод), а регистр,
 * пробелы и разделители не важны. Это лишь выбор ручки там, где сервер сам не разбирает
 * строку (правка поданной заявки): последнее слово - за сервером.
 */
export const isCertificateShaped = (input: string): boolean => {
  const folded = Array.from(input.normalize('NFKC').toUpperCase())
    .map(char => LOOKALIKES[char] ?? char)
    .filter(char => /[\p{L}\p{N}]/u.test(char))
    .join('')

  const body = folded.slice('GIFT'.length)

  return (
    folded.startsWith('GIFT') &&
    body.length === CERTIFICATE_BODY_LENGTH &&
    Array.from(body).every(char => CERTIFICATE_ALPHABET.includes(char))
  )
}

export interface ICheckoutAmounts {
  /** Акции для корзины и формы: с сертификатом - без акций, остаётся только код. */
  promotions: ICartPromotions
  /** Сколько оплатит сертификат; без него `0`. */
  certificateCents: number
  /** Что останется перевести. */
  transferCents: number
}

/**
 * Суммы оформления для экрана. Сертификат - оплата, а не скидка, и заявка с ним акций не
 * получает (промокод остаётся), поэтому с сертификатом акции корзины убираются, а база -
 * корзина минус скидка кода. Это оценка для экрана: настоящую сумму сервер считает при
 * оформлении и пересчитывает, пока заявка ждёт.
 */
export const checkoutAmounts = (
  cartTotalCents: number,
  cartPromotions: ICartPromotions,
  promo: IPromoCheck | null,
  certificate: ICertificateCodeCheck | null
): ICheckoutAmounts => {
  if (certificate === null) {
    const promotions = promo?.promotions ?? cartPromotions

    return { promotions, certificateCents: 0, transferCents: promotions.payableCents }
  }

  const codeDiscountCents = Math.min(promo?.discountCents ?? 0, cartTotalCents)
  const payableCents = cartTotalCents - codeDiscountCents
  const certificateCents = Math.min(certificate.certificate.amountCents, payableCents)

  return {
    promotions: {
      applied: [],
      hints: [],
      gifts: promo?.gifts ?? [],
      itemsDiscountCents: 0,
      orderDiscountCents: codeDiscountCents,
      discountCents: codeDiscountCents,
      payableCents,
    },
    certificateCents,
    transferCents: payableCents - certificateCents,
  }
}
