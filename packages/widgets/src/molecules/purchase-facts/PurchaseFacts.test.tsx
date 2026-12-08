import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PurchaseFacts } from '.'
import { feedPurchaseFacts } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

describe('PurchaseFacts', () => {
  it('рендерится с фикстурой из feed', () => {
    const { container } = renderWidget(<PurchaseFacts {...feedPurchaseFacts()} />)

    expect(container.firstElementChild).not.toBeNull()
  })

  it('блок назван заголовком, и секция подписана им', () => {
    renderWidget(<PurchaseFacts {...feedPurchaseFacts()} />)

    const heading = screen.getByRole('heading', { level: 2, name: 'Коротко о покупке' })

    expect(screen.getByRole('region', { name: 'Коротко о покупке' })).toContainElement(heading)
  })

  it('подпись каждой строки - ссылка на свою справку, значение - текстом рядом', () => {
    renderWidget(<PurchaseFacts {...feedPurchaseFacts()} />)

    expect(screen.getByRole('link', { name: 'Доставка' })).toHaveAttribute('href', '/delivery')
    expect(screen.getByRole('link', { name: 'Оплата' })).toHaveAttribute(
      'href',
      '/delivery#payment'
    )
    expect(screen.getByRole('link', { name: 'Как заказать' })).toHaveAttribute(
      'href',
      '/about#cycle'
    )
    expect(screen.getByRole('link', { name: 'Проверка' })).toHaveAttribute('href', '/about#barcode')
    expect(screen.getAllByRole('term')).toHaveLength(4)
    expect(screen.getAllByRole('definition')).toHaveLength(4)
    expect(screen.getByText(/до 5 рабочих дней от закрытия сбора/)).toBeInTheDocument()
  })

  it('свой заголовок заменяет стандартный', () => {
    renderWidget(<PurchaseFacts {...feedPurchaseFacts()} title="О покупке" />)

    expect(screen.getByRole('heading', { name: 'О покупке' })).toBeInTheDocument()
  })

  it('без фактов не рисует пустую плашку', () => {
    const { container } = renderWidget(<PurchaseFacts facts={[]} />)

    expect(container.querySelector('section')).toBeNull()
  })
})
