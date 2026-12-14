import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { AdminIssuedCertificatesTable, certificateActions } from '.'
import { feedAdminIssuedCertificatesTable } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

describe('AdminIssuedCertificatesTable', () => {
  it('рендерится с фикстурой из feed', () => {
    const { container } = renderWidget(
      <AdminIssuedCertificatesTable {...feedAdminIssuedCertificatesTable()} />
    )

    expect(container.firstElementChild).not.toBeNull()
  })

  it('состояние подписано словом, у покупателя без аккаунта - пометка', () => {
    renderWidget(<AdminIssuedCertificatesTable {...feedAdminIssuedCertificatesTable()} />)

    const [, active, expired, revoked, spent] = screen.getAllByRole('row')

    expect(within(active).getByText('Действует')).toBeInTheDocument()
    expect(within(expired).getByText('Истёк')).toBeInTheDocument()
    expect(within(revoked).getByText('Отозван')).toBeInTheDocument()
    expect(within(revoked).getByText('Аккаунт удалён')).toBeInTheDocument()
    expect(within(spent).getByText('Потрачен')).toBeInTheDocument()
    expect(within(active).getByText('Айгерим Бекова')).toBeInTheDocument()
  })

  it('действия по состоянию: действующий - оба, истёкший - тоже оба, остальные - без меню', () => {
    expect(certificateActions('ACTIVE')).toEqual({ canExtend: true, canRevoke: true })
    expect(certificateActions('EXPIRED')).toEqual({ canExtend: true, canRevoke: true })
    expect(certificateActions('REVOKED')).toEqual({ canExtend: false, canRevoke: false })
    expect(certificateActions('SPENT')).toEqual({ canExtend: false, canRevoke: false })

    renderWidget(<AdminIssuedCertificatesTable {...feedAdminIssuedCertificatesTable()} />)

    expect(screen.getByRole('button', { name: 'Действия «GIFT-AAAA-AAAA»' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Действия «GIFT-BBBB-BBBB»' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Действия «GIFT-CCCC-CCCC»' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Действия «GIFT-DDDD-DDDD»' })).toBeNull()
  })

  it('«Продлить» и «Отозвать» отдают сертификат наверх', async () => {
    const onExtend = vi.fn()
    const onRevoke = vi.fn()
    const props = feedAdminIssuedCertificatesTable()

    renderWidget(
      <AdminIssuedCertificatesTable {...props} onExtend={onExtend} onRevoke={onRevoke} />
    )

    await userEvent.click(screen.getByRole('button', { name: 'Действия «GIFT-AAAA-AAAA»' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Продлить' }))
    expect(onExtend).toHaveBeenCalledWith(props.certificates[0])

    await userEvent.click(screen.getByRole('button', { name: 'Действия «GIFT-AAAA-AAAA»' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Отозвать' }))
    expect(onRevoke).toHaveBeenCalledWith(props.certificates[0])
  })

  it('у истёкшего в меню есть «Отозвать»', async () => {
    renderWidget(<AdminIssuedCertificatesTable {...feedAdminIssuedCertificatesTable()} />)

    await userEvent.click(screen.getByRole('button', { name: 'Действия «GIFT-BBBB-BBBB»' }))

    expect(screen.getByRole('menuitem', { name: 'Продлить' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Отозвать' })).toBeInTheDocument()
  })

  it('копирование отдаёт сертификат, номер заявки - текст без ссылки', async () => {
    const onCopy = vi.fn()
    const props = feedAdminIssuedCertificatesTable()

    renderWidget(<AdminIssuedCertificatesTable {...props} onCopy={onCopy} />)

    await userEvent.click(screen.getByRole('button', { name: 'Скопировать код GIFT-AAAA-AAAA' }))

    expect(onCopy).toHaveBeenCalledWith(props.certificates[0])
    expect(screen.queryAllByRole('link', { name: /^№ / })).toHaveLength(0)
    expect(screen.getAllByText(/^№ /).length).toBeGreaterThan(0)
  })

  it('пустой список показывает emptyState, загрузка - скелетон', () => {
    const { rerender } = renderWidget(
      <AdminIssuedCertificatesTable
        {...feedAdminIssuedCertificatesTable()}
        certificates={[]}
        emptyState={<p>Сертификатов нет</p>}
      />
    )

    expect(screen.getByText('Сертификатов нет')).toBeInTheDocument()

    rerender(
      <AdminIssuedCertificatesTable
        {...feedAdminIssuedCertificatesTable()}
        certificates={[]}
        isLoading={true}
        emptyState={<p>Сертификатов нет</p>}
      />
    )

    expect(screen.queryByText('Сертификатов нет')).toBeNull()
    expect(screen.getByRole('table')).toBeInTheDocument()
  })
})
