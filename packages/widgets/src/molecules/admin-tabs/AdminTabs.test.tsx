import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AdminTabs } from '.'
import { feedAdminTabs } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

describe('AdminTabs', () => {
  it('рендерится с фикстурой из feed', () => {
    const { container } = renderWidget(<AdminTabs {...feedAdminTabs()} />)

    expect(container.firstElementChild).not.toBeNull()
  })

  it('называет навигацию и помечает текущую вкладку', () => {
    renderWidget(<AdminTabs {...feedAdminTabs()} />)

    expect(screen.getByRole('navigation', { name: 'Разделы сертификатов' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Дизайны' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Выпущенные' })).not.toHaveAttribute('aria-current')
  })
})
