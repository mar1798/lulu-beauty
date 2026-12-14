import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { CertificateDetails } from '.'
import { feedCertificateDetails } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

describe('CertificateDetails', () => {
  it('рендерится с фикстурой из feed', () => {
    const { container } = renderWidget(<CertificateDetails {...feedCertificateDetails()} />)

    expect(container.firstElementChild).not.toBeNull()
  })

  it('показывает название, описание и номиналы вместо объёмов', () => {
    const props = feedCertificateDetails()

    renderWidget(<CertificateDetails {...props} />)

    expect(screen.getByRole('heading', { level: 1, name: props.certificate.name })).toBeVisible()
    expect(screen.getByText(props.certificate.description as string)).toBeVisible()
    expect(screen.getAllByRole('radio')).toHaveLength(3)
    expect(screen.getByRole('radiogroup')).toHaveAccessibleName(
      new RegExp(`${props.certificate.name}.*Номинал`)
    )
  })

  it('цена - номинал выбранного варианта, а не минимум по дизайну', () => {
    const props = feedCertificateDetails()
    const second = props.certificate.faceValues[1]

    renderWidget(<CertificateDetails {...props} selectedId={second?.id ?? null} />)

    expect(screen.getAllByText(/5.000 сом/).length).toBeGreaterThan(0)
  })

  it('выбор номинала уходит наружу', async () => {
    const onSelect = vi.fn()
    const props = feedCertificateDetails()

    renderWidget(<CertificateDetails {...props} onSelect={onSelect} />)

    await userEvent.click(screen.getAllByRole('radio')[1] as HTMLElement)
    expect(onSelect).toHaveBeenCalledWith(props.certificate.faceValues[1]?.id)
  })

  it('кладёт действие и пояснение в слоты; сердца и количества нет', () => {
    renderWidget(
      <CertificateDetails
        {...feedCertificateDetails()}
        action={<button type="button">В корзину</button>}
        note={<p>Как это работает</p>}
      />
    )

    expect(screen.getByRole('button', { name: 'В корзину' })).toBeVisible()
    expect(screen.getByText('Как это работает')).toBeVisible()
    expect(screen.queryByRole('button', { name: /избранн/i })).toBeNull()
  })

  it('кончившийся номинал показывает «Нет в наличии»', () => {
    const props = feedCertificateDetails()
    const soldOut = props.certificate.faceValues[2]

    renderWidget(<CertificateDetails {...props} selectedId={soldOut?.id ?? null} />)

    expect(screen.getByText('Нет в наличии')).toBeVisible()
  })
})
