import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { CertificateCodeCard } from '.'
import { feedCertificateCodeCard, feedMyCertificate } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

describe('CertificateCodeCard', () => {
  it('рендерится с фикстурой из feed', () => {
    const { container } = renderWidget(<CertificateCodeCard {...feedCertificateCodeCard()} />)

    expect(container.firstElementChild).not.toBeNull()
  })

  it('действующий: код, дизайн, номинал, остаток, срок и подсказка', () => {
    renderWidget(<CertificateCodeCard {...feedCertificateCodeCard()} />)

    expect(screen.getByText('GIFT-K7M2-XQ9R')).toBeInTheDocument()
    expect(screen.getByText('Весна')).toBeInTheDocument()
    expect(screen.getByText('Номинал')).toBeInTheDocument()
    expect(screen.getByText('Остаток')).toBeInTheDocument()
    expect(screen.getByText(/^Действует до \d{2}\.\d{2}\.\d{4}$/)).toBeInTheDocument()
    expect(
      screen.getByText(
        'Перешлите код получателю - его вводят в поле промокода при оформлении заявки.'
      )
    ).toBeInTheDocument()
  })

  it('копирует код по кнопке', async () => {
    const onCopy = vi.fn()

    renderWidget(<CertificateCodeCard {...feedCertificateCodeCard()} onCopy={onCopy} />)
    await userEvent.click(screen.getByRole('button', { name: 'Скопировать код GIFT-K7M2-XQ9R' }))

    expect(onCopy).toHaveBeenCalledWith('GIFT-K7M2-XQ9R')
  })

  it.each([
    ['EXPIRED', 'Истёк', /^Действовал до \d{2}\.\d{2}\.\d{4}$/],
    ['REVOKED', 'Отозван', /^до \d{2}\.\d{2}\.\d{4}$/],
    ['SPENT', 'Потрачен', /^до \d{2}\.\d{2}\.\d{4}$/],
  ] as const)('%s: бейдж «%s», без копирования и подсказки', (state, label, term) => {
    renderWidget(
      <CertificateCodeCard
        {...feedCertificateCodeCard()}
        certificate={feedMyCertificate({ state })}
      />
    )

    expect(screen.getByText(label)).toBeInTheDocument()
    expect(screen.getByText(term)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Скопировать/ })).toBeNull()
    expect(screen.queryByText(/Перешлите код/)).toBeNull()
  })

  it('без списаний истории нет', () => {
    renderWidget(<CertificateCodeCard {...feedCertificateCodeCard()} />)

    expect(screen.queryByText('История списаний')).toBeNull()
  })

  it('история: дата, сумма, статус и ссылка на заявку', () => {
    renderWidget(
      <CertificateCodeCard
        {...feedCertificateCodeCard()}
        certificate={feedMyCertificate({
          uses: [
            {
              orderId: 'order-7',
              isOwnOrder: true,
              amountCents: 200_000,
              status: 'USED',
              createdAt: '2026-12-01T10:00:00Z',
            },
            {
              orderId: 'order-8',
              isOwnOrder: true,
              amountCents: 100_000,
              status: 'RESERVED',
              createdAt: '2026-12-02T10:00:00Z',
            },
            {
              orderId: 'order-9',
              isOwnOrder: true,
              amountCents: 50_000,
              status: 'RELEASED',
              createdAt: '2026-12-03T10:00:00Z',
            },
          ],
        })}
      />
    )

    const items = within(screen.getByRole('list')).getAllByRole('listitem')

    expect(items).toHaveLength(3)
    expect(within(items[0]).getByText('01.12.2026')).toBeInTheDocument()
    expect(within(items[0]).getByText('Списано')).toBeInTheDocument()
    expect(within(items[1]).getByText('Зарезервировано')).toBeInTheDocument()
    expect(within(items[2]).getByText('Возвращено')).toBeInTheDocument()
    expect(within(items[0]).getByRole('link', { name: 'Заявка' })).toHaveAttribute(
      'href',
      '/orders/order-7'
    )
  })

  it('без адреса заявки строка остаётся без ссылки', () => {
    renderWidget(
      <CertificateCodeCard
        {...feedCertificateCodeCard()}
        buildOrderHref={() => null}
        certificate={feedMyCertificate({
          sourceOrderId: null,
          uses: [
            {
              orderId: 'order-7',
              isOwnOrder: true,
              amountCents: 200_000,
              status: 'USED',
              createdAt: '2026-12-01T10:00:00Z',
            },
          ],
        })}
      />
    )

    expect(screen.queryByRole('link')).toBeNull()
  })

  it('списание из чужой заявки (получателя) без ссылки, даже если адрес известен', () => {
    renderWidget(
      <CertificateCodeCard
        {...feedCertificateCodeCard()}
        certificate={feedMyCertificate({
          sourceOrderId: null,
          uses: [
            {
              orderId: null,
              isOwnOrder: false,
              amountCents: 200_000,
              status: 'USED',
              createdAt: '2026-12-01T10:00:00Z',
            },
          ],
        })}
      />
    )

    expect(screen.getByText('Списано')).toBeInTheDocument()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('ссылка на заявку, в которой куплен сертификат', () => {
    renderWidget(<CertificateCodeCard {...feedCertificateCodeCard()} />)

    expect(screen.getByRole('link', { name: 'Куплен в заявке' })).toHaveAttribute(
      'href',
      '/orders/order-1'
    )
  })
})

describe('CertificateCodeCard: подарок', () => {
  const gift = { isGift: true, sourceOrderId: null, giftMessage: 'С днём рождения!' }

  it('бейдж, текст администратора и подсказка «введите код» вместо «перешлите»', () => {
    renderWidget(
      <CertificateCodeCard {...feedCertificateCodeCard()} certificate={feedMyCertificate(gift)} />
    )

    expect(screen.getByText('Подарок')).toBeInTheDocument()
    expect(screen.getByText('С днём рождения!')).toBeInTheDocument()
    expect(
      screen.getByText('Введите код в поле промокода при оформлении заявки.')
    ).toBeInTheDocument()
    expect(screen.queryByText(/Перешлите код/)).toBeNull()
  })

  it('у истёкшего подарка бейдж и текст остаются, подсказки нет', () => {
    renderWidget(
      <CertificateCodeCard
        {...feedCertificateCodeCard()}
        certificate={feedMyCertificate({ ...gift, state: 'EXPIRED' })}
      />
    )

    expect(screen.getByText('Подарок')).toBeInTheDocument()
    expect(screen.getByText('С днём рождения!')).toBeInTheDocument()
    expect(screen.queryByText(/Введите код/)).toBeNull()
  })

  it('у купленного бейджа нет', () => {
    renderWidget(<CertificateCodeCard {...feedCertificateCodeCard()} />)

    expect(screen.queryByText('Подарок')).toBeNull()
  })
})

describe('CertificateCodeCard: PDF', () => {
  it('«Скачать PDF» есть у действующего с шаблоном и отдаёт сертификат наружу', async () => {
    const onDownloadPdf = vi.fn()
    const props = feedCertificateCodeCard()

    renderWidget(<CertificateCodeCard {...props} onDownloadPdf={onDownloadPdf} />)
    await userEvent.click(screen.getByRole('button', { name: 'Скачать PDF' }))

    expect(onDownloadPdf).toHaveBeenCalledWith(props.certificate)
  })

  it('без шаблона (pdfAvailable: false) кнопки нет', () => {
    renderWidget(
      <CertificateCodeCard
        {...feedCertificateCodeCard()}
        certificate={feedMyCertificate({ pdfAvailable: false })}
        onDownloadPdf={vi.fn()}
      />
    )

    expect(screen.queryByRole('button', { name: 'Скачать PDF' })).toBeNull()
  })

  it('у истёкшего кнопки нет', () => {
    renderWidget(
      <CertificateCodeCard
        {...feedCertificateCodeCard()}
        certificate={feedMyCertificate({ state: 'EXPIRED' })}
        onDownloadPdf={vi.fn()}
      />
    )

    expect(screen.queryByRole('button', { name: 'Скачать PDF' })).toBeNull()
  })
})
