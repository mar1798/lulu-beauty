// @vitest-environment node

import { describe, expect, it } from 'vitest'
import { ApiError, messageForError, toApiError } from '../apiErrors'
import { movedBrandSlug, movedProductSlug } from './catalog'

/**
 * Прежний слаг переименованного товара: API отвечает 404 `product_moved` и кладёт
 * нынешний `slug` рядом с кодом, а страница товара превращает это в постоянную
 * переадресацию (`SEO_PLAN.md`, 8.3). Здесь проверяется, что слаг доходит от тела
 * ответа до `getStaticProps` и что чужие ошибки за переезд не принимаются.
 */

const respond = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

describe('movedProductSlug', () => {
  it('достаёт нынешний слаг из ответа на прежний', async () => {
    const error = await toApiError(
      respond(404, { detail: 'product_moved', slug: 'medicube-toner' })
    )

    expect(error.code).toBe('product_moved')
    expect(movedProductSlug(error)).toBe('medicube-toner')
  })

  it('не путает переезд со снятием и с несуществующим слагом', async () => {
    expect(movedProductSlug(await toApiError(respond(410, { detail: 'product_gone' })))).toBeNull()
    expect(
      movedProductSlug(await toApiError(respond(404, { detail: 'product_not_found' })))
    ).toBeNull()
    expect(movedProductSlug(new Error('boom'))).toBeNull()
  })

  it('без слага в теле переезда нет', () => {
    expect(movedProductSlug(new ApiError(404, 'product_moved'))).toBeNull()
    expect(movedProductSlug(new ApiError(404, 'product_moved', [], { slug: 42 }))).toBeNull()
  })
})

describe('movedBrandSlug', () => {
  it('достаёт нынешний слаг бренда из ответа на прежний', async () => {
    const error = await toApiError(respond(404, { detail: 'brand_moved', slug: 'b-lab' }))

    expect(movedBrandSlug(error)).toBe('b-lab')
  })

  it('не путает переезд бренда с переездом товара и с неизвестным брендом', async () => {
    expect(
      movedBrandSlug(await toApiError(respond(404, { detail: 'product_moved', slug: 'x' })))
    ).toBeNull()
    expect(movedBrandSlug(await toApiError(respond(404, { detail: 'brand_not_found' })))).toBeNull()
    expect(movedBrandSlug(new ApiError(404, 'brand_moved'))).toBeNull()
  })
})

describe('тексты новых кодов', () => {
  it.each([
    ['product_moved', 404, 'catalog.wanted'],
    ['slug_in_history', 409, 'admin.product.create'],
    ['slug_in_history', 409, 'admin.product.update'],
    ['brand_moved', 404, 'catalog.wanted'],
  ] as const)('%s даёт русский текст без длинного тире', (code, status, scope) => {
    const message = messageForError(new ApiError(status, code), scope)

    expect(message).toMatch(/[а-яё]/i)
    expect(message).not.toContain(code)
    expect(message).not.toContain('—')
  })
})
