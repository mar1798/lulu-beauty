import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ProductShelf } from '.'
import { feedProductShelf } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

describe('ProductShelf', () => {
  it('рендерится с фикстурой из feed', () => {
    const { container } = renderWidget(<ProductShelf {...feedProductShelf()} />)

    expect(container.firstElementChild).not.toBeNull()
  })

  it('показывает заголовок секции, ссылку «все» и карточки сетки', () => {
    const feed = feedProductShelf()

    const { container } = renderWidget(<ProductShelf {...feed} />)

    expect(screen.getByRole('heading', { level: 2, name: 'Другие товары Anua' })).not.toBeNull()
    expect(screen.getByRole('link', { name: 'Все товары Anua' }).getAttribute('href')).toBe(
      '/brands/anua'
    )
    expect(container.querySelectorAll('article')).toHaveLength(feed.products.length)
  })

  it('без ссылки рисует только заголовок и сетку', () => {
    renderWidget(<ProductShelf {...feedProductShelf()} link={undefined} />)

    expect(screen.queryByRole('link', { name: 'Все товары Anua' })).toBeNull()
  })

  /* Пустая полка не оставляет заголовка над пустотой. */
  it('пустая полка не рендерит ничего', () => {
    const { container } = renderWidget(<ProductShelf {...feedProductShelf()} products={[]} />)

    expect(container.querySelector('section')).toBeNull()
    expect(screen.queryByRole('heading')).toBeNull()
  })
})
