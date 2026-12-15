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

  it('ведёт на страницу бренда и показывает имя и число товаров', () => {
    renderWidget(<BrandIndex {...feedBrandIndex()} />)

    const link = screen.getByRole('link', { name: /B:Lab/ })

    expect(link.getAttribute('href')).toBe('/brands/b-lab')
    expect(link.textContent).toBe('B:Lab3 товара')
  })
})
