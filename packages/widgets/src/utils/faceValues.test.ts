import { describe, expect, it } from 'vitest'
import type { IFaceValueRow } from '../types'
import { newFaceValueRow, toFaceValueInputs, validateFaceValueRows } from './faceValues'

const saved = (cents: number): IFaceValueRow => ({
  key: `saved-${cents}`,
  id: `id-${cents}`,
  faceValueCents: cents,
  price: '',
  inStock: true,
})

const typed = (price: string): IFaceValueRow => ({ ...newFaceValueRow(), price })

describe('validateFaceValueRows', () => {
  it('сохранённые строки не проверяются, пустая новая - ошибка', () => {
    const { rowErrors } = validateFaceValueRows([saved(300000), typed('')])

    expect(rowErrors).toEqual([null, 'Укажите сумму номинала'])
  })

  it('ноль и слишком большая сумма отклоняются', () => {
    const { rowErrors } = validateFaceValueRows([typed('0'), typed('99999999')])

    expect(rowErrors[0]).toBe('Номинал должен быть больше нуля')
    expect(rowErrors[1]).toBe('Слишком большая сумма')
  })

  it('копейки отклоняются: номинал - целые сомы', () => {
    const { rowErrors } = validateFaceValueRows([typed('30,5'), typed('3000')])

    expect(rowErrors).toEqual(['Номинал - целым числом сом', null])
  })

  it('повтор - ошибка у второй строки, в том числе против сохранённой', () => {
    const { rowErrors } = validateFaceValueRows([saved(300000), typed('3000'), typed('500')])

    expect(rowErrors).toEqual([null, 'Такой номинал уже есть - оставьте одну строку', null])
  })

  it('пустой список - ошибка списка', () => {
    expect(validateFaceValueRows([]).listError).toBe('Добавьте хотя бы один номинал')
  })
})

describe('toFaceValueInputs', () => {
  it('сохранённые идут с id, новые - без, сомы переводятся в копейки', () => {
    expect(toFaceValueInputs([saved(300000), typed('1250')])).toEqual([
      { id: 'id-300000', faceValueCents: 300000, inStock: true },
      { faceValueCents: 125000, inStock: true },
    ])
  })
})
