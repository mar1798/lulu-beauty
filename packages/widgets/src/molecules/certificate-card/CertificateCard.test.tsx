import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { CertificateCard } from '.'
import { feedCertificateCard, feedProductImageDto } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

describe('CertificateCard', () => {
  it('рендерится с фикстурой из feed', () => {
    const { container } = renderWidget(<CertificateCard {...feedCertificateCard()} />)

    expect(container.firstElementChild).not.toBeNull()
  })

  it('пустое описание не рисует пустой абзац', () => {
    const props = feedCertificateCard()

    renderWidget(
      <CertificateCard {...props} certificate={{ ...props.certificate, description: '' }} />
    )

    expect(screen.queryByText('Сертификат на покупки в Sululu.')).toBeNull()
    expect(document.querySelectorAll('p')).toHaveLength(0)
  })

  it('называет номиналы суммой и отмечает выбранный', () => {
    const props = feedCertificateCard()

    renderWidget(<CertificateCard {...props} />)

    const options = screen.getAllByRole('radio')
    expect(options).toHaveLength(3)
    expect(options[0]).toHaveTextContent(/^3.000$/)
    expect(options[0]).toHaveAccessibleName(/3.000 сом/)
    expect(options[0]).toHaveAttribute('aria-checked', 'true')
    expect(options[1]).toHaveAttribute('aria-checked', 'false')
  })

  it('кончившийся номинал погашен и не выбирается', async () => {
    const onSelect = vi.fn()

    renderWidget(<CertificateCard {...feedCertificateCard()} onSelect={onSelect} />)

    const soldOut = screen.getAllByRole('radio')[2]
    expect(soldOut).toBeDisabled()
    await userEvent.click(soldOut as HTMLElement)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('стрелка выбирает следующий номинал в наличии, минуя погашенные', async () => {
    const onSelect = vi.fn()
    const props = feedCertificateCard()

    renderWidget(<CertificateCard {...props} onSelect={onSelect} />)

    const first = screen.getAllByRole('radio')[0] as HTMLElement
    first.focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(onSelect).toHaveBeenCalledWith(props.certificate.faceValues[1]?.id)
  })

  it('радиогруппа подписана названием дизайна и словом «Сумма»', () => {
    const props = feedCertificateCard()

    renderWidget(<CertificateCard {...props} />)

    expect(screen.getByRole('radiogroup', { name: /Сумма/ })).toHaveAccessibleName(
      new RegExp(props.certificate.name)
    )
  })

  it('Home и End выбирают первый и последний номинал в наличии', async () => {
    const onSelect = vi.fn()
    const props = feedCertificateCard()

    renderWidget(<CertificateCard {...props} onSelect={onSelect} />)

    const second = screen.getAllByRole('radio')[1] as HTMLElement
    second.focus()
    await userEvent.keyboard('{End}')
    expect(onSelect).toHaveBeenLastCalledWith(props.certificate.faceValues[1]?.id)
    await userEvent.keyboard('{Home}')
    expect(onSelect).toHaveBeenLastCalledWith(props.certificate.faceValues[0]?.id)
  })

  it('без фото показывает заглушку, с фото - картинку', () => {
    const props = feedCertificateCard()

    const { container, rerender } = renderWidget(<CertificateCard {...props} />)
    expect(container.querySelector('img')).toBeNull()

    rerender(
      <CertificateCard
        {...props}
        certificate={{ ...props.certificate, images: [feedProductImageDto(true, 0)] }}
      />
    )
    expect(container.querySelector('img')).not.toBeNull()
  })

  it('название ведёт на страницу дизайна, слот действия выводится', () => {
    renderWidget(<CertificateCard {...feedCertificateCard()} action={<button>В корзину</button>} />)

    expect(screen.getByRole('link', { name: /Подарочный сертификат/ })).toHaveAttribute(
      'href',
      '/catalog/podarochnyj-sertifikat'
    )
    expect(screen.getByRole('button', { name: 'В корзину' })).toBeInTheDocument()
  })
})
