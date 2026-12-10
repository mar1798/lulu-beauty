import { describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import { BrandIndex } from '.'
import { feedBrandIndex } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

describe('BrandIndex', () => {
  it('рендерится с фикстурой из feed', () => {
    const { container } = renderWidget(<BrandIndex {...feedBrandIndex()} />)

    expect(container.firstElementChild).not.toBeNull()
  })

  it('ведёт на страницу бренда и показывает русские написания и число товаров', () => {
    renderWidget(<BrandIndex {...feedBrandIndex()} />)

    const link = screen.getByRole('link', { name: /B:Lab/ })

    expect(link.getAttribute('href')).toBe('/brands/b-lab')
    expect(link.textContent).toContain('Б Лаб, Би Лаб')
    expect(link.textContent).toContain('3 товара')
  })

  it('не рисует пустую строку написаний', () => {
    renderWidget(<BrandIndex {...feedBrandIndex()} />)

    const link = screen.getByRole('link', { name: /Celimax/ })

    expect(link.textContent).toBe('Celimax1 товар')
  })
})
