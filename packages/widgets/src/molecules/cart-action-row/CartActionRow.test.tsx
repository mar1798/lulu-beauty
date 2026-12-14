import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CartActionRow } from '.'
import { feedCartActionRow } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

describe('CartActionRow', () => {
  it('рендерится с фикстурой из feed', () => {
    const { container } = renderWidget(<CartActionRow {...feedCartActionRow()} />)

    expect(container.firstElementChild).not.toBeNull()
  })

  it('количество показывается, только когда позиция в корзине', () => {
    const { rerender } = renderWidget(<CartActionRow {...feedCartActionRow()} />)

    expect(screen.queryByText('1 шт.')).toBeNull()
    expect(screen.getByText('В корзину')).toBeInTheDocument()

    rerender(<CartActionRow {...feedCartActionRow()} isInCart={true} />)

    expect(screen.getByText('1 шт.')).toBeInTheDocument()
  })
})
