import { screen } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { AdminCertificateGrantDialog } from '.'
import type { IAdminCertificateGrantDialogProps } from '../../types'
import {
  feedAdminCertificateGrantDialog,
  feedCertificateDesign,
  feedCustomerOption,
  feedCustomerSelect,
} from '../../stories/feed'
import { renderWidget } from '../../testing/render'

const TODAY = '2026-12-12'

const spring = feedCertificateDesign({
  id: 'spring',
  name: 'Весна',
  faceValues: [
    { id: 'spring-5000', faceValueCents: 500_000, inStock: false },
    { id: 'spring-3000', faceValueCents: 300_000, inStock: true },
  ],
})
const winter = feedCertificateDesign({
  id: 'winter',
  name: 'Зима',
  faceValues: [{ id: 'winter-1000', faceValueCents: 100_000, inStock: true }],
})
const archived = feedCertificateDesign({
  id: 'old',
  name: 'Архивный',
  deletedAt: '2026-01-01T00:00:00Z',
})

const recipient = feedCustomerOption({ id: 'user-1', name: 'Айгуль' })

const props = (
  overrides: Partial<IAdminCertificateGrantDialogProps> = {}
): IAdminCertificateGrantDialogProps => ({
  ...feedAdminCertificateGrantDialog(),
  designs: [spring, winter, archived],
  customerSelect: { ...feedCustomerSelect(), value: recipient },
  today: TODAY,
  ...overrides,
})

const submit = (): HTMLElement => screen.getByRole('button', { name: 'Выдать' })
const design = (): HTMLElement => screen.getByRole('combobox', { name: /Дизайн/ })
const faceValue = (): HTMLElement => screen.getByRole('combobox', { name: /Номинал/ })

const choose = async (user: UserEvent, field: HTMLElement, option: RegExp): Promise<void> => {
  await user.click(field)
  await user.click(screen.getByRole('option', { name: option }))
}

/** Окно рендерится порталом: шаблонный smoke-тест не подходит. */
describe('AdminCertificateGrantDialog', () => {
  it('отдаёт набранное: срок по умолчанию - три месяца, тексты обрезаны', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn()

    renderWidget(<AdminCertificateGrantDialog {...props({ onSubmit })} />)

    expect(screen.getByLabelText(/Действует до/)).toHaveValue('2027-03-12')
    expect(submit()).toBeDisabled()

    await choose(user, design(), /Весна/)
    await choose(user, faceValue(), /3\s000/)
    await user.type(screen.getByLabelText(/За что/), '  за отзыв  ')
    await user.click(submit())

    expect(onSubmit).toHaveBeenCalledWith({
      userId: 'user-1',
      designId: 'spring',
      variantId: 'spring-3000',
      validUntil: '2027-03-12',
      note: 'за отзыв',
      message: null,
    })
  })

  it('номинал «нет в наличии» выбирается', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn()

    renderWidget(<AdminCertificateGrantDialog {...props({ onSubmit })} />)
    await choose(user, design(), /Весна/)
    await choose(user, faceValue(), /нет в наличии/)
    await user.click(submit())

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ variantId: 'spring-5000' }))
  })

  it('смена дизайна сбрасывает номинал, архивный дизайн не предлагается', async () => {
    const user = userEvent.setup()

    renderWidget(<AdminCertificateGrantDialog {...props()} />)
    await choose(user, design(), /Весна/)
    await choose(user, faceValue(), /3\s000/)
    expect(submit()).toBeEnabled()

    await user.click(design())
    expect(screen.queryByRole('option', { name: /Архивный/ })).toBeNull()
    await user.click(screen.getByRole('option', { name: /Зима/ }))

    expect(faceValue()).toHaveTextContent('Выберите номинал')
    expect(submit()).toBeDisabled()
  })

  it('без получателя выдать нельзя', async () => {
    const user = userEvent.setup()

    renderWidget(
      <AdminCertificateGrantDialog {...props({ customerSelect: feedCustomerSelect() })} />
    )
    await choose(user, design(), /Весна/)
    await choose(user, faceValue(), /3\s000/)

    expect(submit()).toBeDisabled()
  })

  it('не привязан к боту - предупреждение', () => {
    renderWidget(
      <AdminCertificateGrantDialog
        {...props({
          customerSelect: {
            ...feedCustomerSelect(),
            value: feedCustomerOption({ telegramLinked: false }),
          },
        })}
      />
    )

    expect(screen.getByText(/передайте код самостоятельно/)).toBeInTheDocument()
  })

  it('у привязанного к боту предупреждения нет', () => {
    renderWidget(<AdminCertificateGrantDialog {...props()} />)

    expect(screen.queryByText(/передайте код самостоятельно/)).toBeNull()
  })

  it('ошибка сервера остаётся в окне, набранное не теряется', async () => {
    const user = userEvent.setup()
    const initial = props()
    const { rerender } = renderWidget(<AdminCertificateGrantDialog {...initial} />)

    await choose(user, design(), /Весна/)
    await choose(user, faceValue(), /3\s000/)
    await user.type(screen.getByLabelText(/Сообщение получателю/), 'С днём рождения!')
    rerender(<AdminCertificateGrantDialog {...initial} error="Номинал больше не продаётся" />)

    expect(screen.getByText('Номинал больше не продаётся')).toBeInTheDocument()
    expect(screen.getByLabelText(/Сообщение получателю/)).toHaveValue('С днём рождения!')
    expect(design()).toHaveTextContent('Весна')
  })

  it('повторное открытие начинается с чистого окна', async () => {
    const user = userEvent.setup()
    const initial = props()
    const { rerender } = renderWidget(<AdminCertificateGrantDialog {...initial} />)

    await user.type(screen.getByLabelText(/За что/), 'за отзыв')
    rerender(<AdminCertificateGrantDialog {...initial} isOpen={false} />)
    rerender(<AdminCertificateGrantDialog {...initial} />)

    expect(await screen.findByLabelText(/За что/)).toHaveValue('')
  })

  it('прошедшая дата: ошибка у поля; границы у нативного выбора', async () => {
    const user = userEvent.setup()

    renderWidget(<AdminCertificateGrantDialog {...props()} />)
    const input = screen.getByLabelText(/Действует до/)

    expect(input).toHaveAttribute('min', TODAY)
    expect(input).toHaveAttribute('max', '2031-12-15')

    await choose(user, design(), /Весна/)
    await choose(user, faceValue(), /3\s000/)
    await user.clear(input)
    await user.type(input, '2026-12-01')

    expect(screen.getByText(/Дата уже прошла/)).toBeInTheDocument()
    expect(submit()).toBeDisabled()
  })

  it('пока дизайны грузятся, выбирать нечего', () => {
    renderWidget(<AdminCertificateGrantDialog {...props({ designs: null })} />)

    expect(design()).toBeDisabled()
    expect(design()).toHaveTextContent('Загружаем…')
    expect(faceValue()).toBeDisabled()
  })

  it('дизайны не загрузились: есть ошибка и нет «Загружаем…»', () => {
    renderWidget(
      <AdminCertificateGrantDialog {...props({ designs: null, designsError: 'Нет связи' })} />
    )

    expect(screen.getByText('Дизайны не загрузились')).toBeInTheDocument()
    expect(design()).toHaveTextContent('Выберите дизайн')
    expect(screen.queryByText('Загружаем…')).toBeNull()
  })
})
