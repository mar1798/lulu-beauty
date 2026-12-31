import { describe, expect, it } from 'vitest'
import { ApiError, messageForError } from './apiErrors'

describe('ошибки подарочных сертификатов (выпуск и отзыв)', () => {
  it('отзыв и продление в реестре называют причину своим текстом', () => {
    expect(
      messageForError(new ApiError(409, 'certificate_partially_used'), 'admin.certificate.revoke')
    ).toMatch(/Отозвать можно только остаток/)
    expect(
      messageForError(new ApiError(409, 'certificate_reserved'), 'admin.certificate.revoke')
    ).toMatch(/неоплаченная заявка/)
    expect(
      messageForError(new ApiError(404, 'certificate_not_found'), 'admin.certificate.revoke')
    ).toMatch(/Сертификата больше нет/)
    expect(
      messageForError(new ApiError(409, 'certificate_revoked'), 'admin.certificate.extend')
    ).toMatch(/отозван/)
    expect(
      messageForError(
        new ApiError(422, 'certificate_valid_until_invalid'),
        'admin.certificate.extend'
      )
    ).toMatch(/пять лет/)
  })

  it('выдача в подарок объясняет каждый отказ', () => {
    for (const [status, code, text] of [
      [404, 'user_not_found', /Клиент удалил аккаунт/],
      [404, 'product_not_found', /в архив/],
      [409, 'product_kind_mismatch', /обычный товар/],
      [404, 'certificate_face_value_not_found', /номинала/],
      [422, 'certificate_valid_until_invalid', /пять лет/],
    ] as const) {
      expect(messageForError(new ApiError(status, code), 'admin.certificate.grant')).toMatch(text)
    }
  })

  it('смена статуса и удаление заявки с кодами отказывают по-русски', () => {
    expect(messageForError(new ApiError(409, 'order_has_certificates'), 'admin.orders')).toMatch(
      /сначала отмените заявку/
    )
    expect(
      messageForError(new ApiError(409, 'certificate_partially_used'), 'admin.orders')
    ).toMatch(/отзовите остаток/)
  })

  it('правка оплаченной заявки с сертификатом и код владельца с GIFT-', () => {
    expect(
      messageForError(new ApiError(409, 'certificate_line_frozen'), 'admin.order.edit')
    ).toMatch(/строку с сертификатом не меняют/)
    expect(
      messageForError(new ApiError(422, 'promo_code_invalid'), 'admin.promoCode.create')
    ).toMatch(/GIFT-/)
  })

  it('товар в заявку вне сбора не добавить', () => {
    expect(messageForError(new ApiError(409, 'order_without_cycle'), 'admin.order.edit')).toMatch(
      /оформлена вне сбора/
    )
  })
})

describe('ошибки оплаты заявки сертификатом', () => {
  it.each([
    ['certificate_not_found', /Такого сертификата нет/],
    ['certificate_expired', /Срок действия/],
    ['certificate_empty', /нет остатка/],
    ['certificate_not_payable_by_certificate', /нельзя оплатить/],
    ['order_has_certificate', /уже есть сертификат/],
  ])('%s под применением говорит своим текстом', (code, text) => {
    expect(messageForError(new ApiError(409, code), 'order.certificate.apply')).toMatch(text)
  })

  it('снятие сертификата объясняет закрытую заявку', () => {
    expect(
      messageForError(new ApiError(409, 'order_not_editable'), 'order.certificate.remove')
    ).toMatch(/Убрать сертификат/)
  })
})

describe('ошибки шаблона PDF и скачивания', () => {
  it('скачивание PDF: чужой и отсутствующий сертификат, дизайн без шаблона', () => {
    expect(messageForError(new ApiError(404, 'certificate_not_found'), 'certificates.pdf')).toMatch(
      /Такого сертификата нет/
    )
    expect(
      messageForError(new ApiError(404, 'certificate_pdf_unavailable'), 'certificates.pdf')
    ).toMatch(/PDF/)
  })

  it('шаблон: слишком маленькая картинка и неверные рамки', () => {
    expect(
      messageForError(new ApiError(422, 'template_image_too_small'), 'admin.certificate.template')
    ).not.toBe('')
    expect(
      messageForError(new ApiError(422, 'template_boxes_invalid'), 'admin.certificate.template')
    ).not.toBe('')
  })
})
