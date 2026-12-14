import { describe, expect, it } from 'vitest'
import { MIN_BOX_SIDE, clampFontSize, isHexColor, moveBox, resizeBox } from './certificateBoxes'
import type { ICertificateBox } from '../types'

const box: ICertificateBox = {
  x: 0.2,
  y: 0.2,
  w: 0.4,
  h: 0.1,
  fontSize: 0.05,
  color: '#000000',
  align: 'center',
  bold: false,
}

describe('certificateBoxes', () => {
  it('рамка не выходит за картинку при сдвиге', () => {
    expect(moveBox(box, 5, 5)).toMatchObject({ x: 0.6, y: 0.9 })
    expect(moveBox(box, -5, -5)).toMatchObject({ x: 0, y: 0 })
  })

  it('размер держится между минимумом и краем картинки', () => {
    expect(resizeBox(box, 5, 5)).toMatchObject({ w: 0.8, h: 0.8 })
    expect(resizeBox(box, -5, -5)).toMatchObject({ w: MIN_BOX_SIDE, h: MIN_BOX_SIDE })
  })

  it('размер шрифта зажат в границы бэкенда', () => {
    expect(clampFontSize(0)).toBe(0.005)
    expect(clampFontSize(1)).toBe(0.2)
  })

  it('цвет - только #RRGGBB', () => {
    expect(isHexColor('#aabbcc')).toBe(true)
    expect(isHexColor('#abc')).toBe(false)
  })
})
