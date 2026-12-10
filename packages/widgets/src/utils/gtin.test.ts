import { describe, expect, it } from 'vitest'
import { gs1CheckDigit, gtinKey, gtinProperty, parseGtin } from './gtin'

describe('штрихкод', () => {
  it('принимает EAN-13, EAN-8, UPC-A и GTIN-14 с верной контрольной цифрой', () => {
    for (const gtin of ['4006381333931', '96385074', '036000291452', '10036000291459']) {
      expect(parseGtin(gtin)).toEqual({ gtin, problem: null })
    }
  })

  it('выбрасывает пробелы и дефисы, пустое - null', () => {
    expect(parseGtin(' 4006 3813-33931 ')).toEqual({ gtin: '4006381333931', problem: null })
    expect(parseGtin('  ')).toEqual({ gtin: null, problem: null })
  })

  it('различает неверный формат и неверную контрольную цифру', () => {
    expect(parseGtin('40063813339').problem).toBe('format')
    expect(parseGtin('4006381333A31').problem).toBe('format')
    expect(parseGtin('4006381333932').problem).toBe('checkDigit')
  })

  it('считает контрольную цифру по GS1', () => {
    expect(gs1CheckDigit('400638133393')).toBe(1)
  })

  it('UPC-A и тот же номер EAN-13 - один товар', () => {
    expect(gtinKey('036000291452')).toBe(gtinKey('0036000291452'))
  })

  it('называет свойство schema.org по длине', () => {
    expect(gtinProperty('4006381333931')).toBe('gtin13')
    expect(gtinProperty('96385074')).toBe('gtin8')
    expect(gtinProperty('036000291452')).toBe('gtin12')
    expect(gtinProperty('10036000291459')).toBe('gtin14')
    expect(gtinProperty('123')).toBe('gtin')
  })
})
