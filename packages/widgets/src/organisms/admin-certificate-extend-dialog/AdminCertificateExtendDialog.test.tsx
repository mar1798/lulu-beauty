import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { AdminCertificateExtendDialog, defaultExtendDate, extendDateError, maxExtendDate } from '.'
import { feedAdminCertificateExtendDialog } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

const TODAY = '2026-12-12'

/** Окно рендерится порталом: шаблонный smoke-тест не подходит. */
describe('AdminCertificateExtendDialog', () => {
  it('сохраняет подходящую дату и называет последний день', async () => {
    const onSubmit = vi.fn()

    renderWidget(
      <AdminCertificateExtendDialog {...feedAdminCertificateExtendDialog()} onSubmit={onSubmit} />
    )

    expect(screen.getByText(/Последний день/)).toBeInTheDocument()
    expect(screen.getByText(/до конца выбранного дня/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Сохранить срок' }))

    expect(onSubmit).toHaveBeenCalledTimes(1)
  })

  it('прошедшая дата: ошибка у поля, сохранить нельзя', async () => {
    const onSubmit = vi.fn()

    renderWidget(
      <AdminCertificateExtendDialog
        {...feedAdminCertificateExtendDialog()}
        value="2026-12-01"
        onSubmit={onSubmit}
      />
    )

    expect(screen.getByText(/Дата уже прошла/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Сохранить срок' }))

    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('дата дальше пяти лет: ошибка, сохранить нельзя', () => {
    renderWidget(
      <AdminCertificateExtendDialog {...feedAdminCertificateExtendDialog()} value="2032-01-01" />
    )

    expect(screen.getByText('Не дальше чем через пять лет')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Сохранить срок' })).toBeDisabled()
  })

  it('нативный выбор даты ограничен сегодняшним днём и пределом', () => {
    renderWidget(<AdminCertificateExtendDialog {...feedAdminCertificateExtendDialog()} />)

    const input = screen.getByLabelText('Действует до')

    expect(input).toHaveAttribute('min', TODAY)
    expect(input).toHaveAttribute('max', '2031-12-15')
  })

  it('ответ сервера остаётся в окне', () => {
    renderWidget(
      <AdminCertificateExtendDialog
        {...feedAdminCertificateExtendDialog()}
        error="Сертификат отозван"
      />
    )

    expect(screen.getByText('Сертификат отозван')).toBeInTheDocument()
  })
})

describe('границы даты продления', () => {
  it('сегодня подходит, вчера - нет', () => {
    expect(extendDateError(TODAY, TODAY)).toBeNull()
    expect(extendDateError('2026-12-11', TODAY)).not.toBeNull()
    expect(extendDateError('', TODAY)).not.toBeNull()
  })

  it('предел - меньше 5 x 366 суток от сегодня', () => {
    const max = maxExtendDate(TODAY)

    expect(extendDateError(max, TODAY)).toBeNull()
    expect(extendDateError('2031-12-16', TODAY)).not.toBeNull()
    expect(max).toBe('2031-12-15')
  })

  it('по умолчанию: действующий - месяц от срока, истёкший - месяц от сегодня, число не вылезает за месяц', () => {
    expect(defaultExtendDate('2027-01-15', TODAY)).toBe('2027-02-15')
    expect(defaultExtendDate('2027-01-31', TODAY)).toBe('2027-02-28')
    expect(defaultExtendDate('2026-11-01', TODAY)).toBe('2027-01-12')
    expect(defaultExtendDate('2026-12-12', '2026-12-31')).toBe('2027-01-31')
  })
})
