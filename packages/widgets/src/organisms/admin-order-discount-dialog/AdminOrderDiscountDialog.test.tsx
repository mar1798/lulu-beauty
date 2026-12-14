import { describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminOrderDiscountDialog } from '.'
import { formatPrice } from '../../atoms/price'
import { feedAdminOrder, feedAdminOrderDiscountDialog, feedOrderItem } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

/**
 * Окно рендерится порталом, поэтому шаблонный smoke-тест не подходит.
 * Проверяем, что уходит в `onSubmit`, предпросмотр суммы и отказ без размера.
 */
describe('AdminOrderDiscountDialog', () => {
  it('скидка процентом на всю заявку с причиной', async () => {
    const onSubmit = vi.fn()
    const user = userEvent.setup()

    renderWidget(
      <AdminOrderDiscountDialog {...feedAdminOrderDiscountDialog()} onSubmit={onSubmit} />
    )
    await user.type(screen.getByLabelText(/Размер, %/), '10')
    await user.type(screen.getByLabelText(/Причина/), '  Постоянный клиент ')
    await user.click(screen.getByRole('button', { name: 'Дать скидку' }))

    expect(onSubmit).toHaveBeenCalledWith({
      itemId: null,
      kind: 'PERCENT',
      value: 10,
      note: 'Постоянный клиент',
    })
  })

  it('отдаёт набранное на расчёт и показывает сумму, которую вернула страница', async () => {
    const onDraftChange = vi.fn()
    const user = userEvent.setup()

    renderWidget(
      <AdminOrderDiscountDialog {...feedAdminOrderDiscountDialog()} onDraftChange={onDraftChange} />
    )
    await user.type(screen.getByLabelText(/Размер, %/), '10')

    expect(onDraftChange).toHaveBeenLastCalledWith({ itemId: null, kind: 'PERCENT', value: 10 })
    // Сумму считает бэкенд — в окне то, что пришло в `preview`.
    expect(screen.getByText(/Было/)).toBeTruthy()
    // Разряды Intl разделяет неразрывным пробелом, который нормализатор
    // testing-library сворачивает, — сравниваем текст как есть.
    expect(
      screen.getAllByText((_, element) => element?.textContent === formatPrice(378_000))
    ).not.toHaveLength(0)
  })

  it('у выбранной строки показывает цену за штуку и сумму строки', async () => {
    const user = userEvent.setup()

    renderWidget(<AdminOrderDiscountDialog {...feedAdminOrderDiscountDialog()} />)
    await user.click(screen.getByRole('combobox', { name: 'Скидка на' }))
    await user.click(screen.getByRole('option', { name: /Тонер Heartleaf/ }))

    expect(screen.getByText('× 2 шт')).toBeTruthy()
    expect(
      screen.getAllByText((_, element) => element?.textContent === formatPrice(150_000))
    ).not.toHaveLength(0)
    expect(
      screen.getAllByText((_, element) => element?.textContent === formatPrice(300_000))
    ).not.toHaveLength(0)
  })

  it('отказ бэкенда виден у поля и не даёт отправить', async () => {
    const onSubmit = vi.fn()
    const user = userEvent.setup()
    const preview = {
      totalCents: null,
      error: 'Скидка больше суммы, с которой она снимается',
      isPending: false,
    }

    renderWidget(
      <AdminOrderDiscountDialog
        {...feedAdminOrderDiscountDialog()}
        preview={preview}
        onSubmit={onSubmit}
      />
    )
    await user.type(screen.getByLabelText(/Размер, %/), '90')
    await user.click(screen.getByRole('button', { name: 'Дать скидку' }))

    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByText('Скидка больше суммы, с которой она снимается')).toBeTruthy()
  })

  it('без размера не отправляет', async () => {
    const onSubmit = vi.fn()
    const user = userEvent.setup()

    renderWidget(
      <AdminOrderDiscountDialog {...feedAdminOrderDiscountDialog()} onSubmit={onSubmit} />
    )
    await user.click(screen.getByRole('button', { name: 'Дать скидку' }))

    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByText('Процент от 1 до 100')).toBeTruthy()
  })

  it('стоящую скидку можно снять', async () => {
    const onRemove = vi.fn()
    const user = userEvent.setup()
    const props = feedAdminOrderDiscountDialog()
    const order =
      props.order === null
        ? null
        : {
            ...props.order,
            discountKind: 'AMOUNT' as const,
            discountValue: 50_000,
            discountNote: 'Акция',
            discountCents: 50_000,
          }

    renderWidget(<AdminOrderDiscountDialog {...props} order={order} onRemove={onRemove} />)

    expect(screen.getByText(`Сейчас: скидка ${formatPrice(50_000)} - Акция`)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Снять скидку' }))

    expect(onRemove).toHaveBeenCalledWith(null)
  })

  it('пока чек на проверке, скидку не дать', () => {
    const props = feedAdminOrderDiscountDialog()
    const order = props.order === null ? null : { ...props.order, hasReceipt: true }

    renderWidget(<AdminOrderDiscountDialog {...props} order={order} />)

    expect(screen.getByText('Чек на проверке')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Дать скидку' })).toBeDisabled()
  })

  it('та же скидка с той же причиной — не изменение', () => {
    const props = feedAdminOrderDiscountDialog()
    const order =
      props.order === null
        ? null
        : {
            ...props.order,
            discountKind: 'PERCENT' as const,
            discountValue: 10,
            discountNote: null,
            discountCents: 42_000,
          }

    renderWidget(<AdminOrderDiscountDialog {...props} order={order} />)

    expect(screen.getByRole('button', { name: 'Изменить скидку' })).toBeDisabled()
    expect(screen.getByText('Скидка уже такая - измените размер или причину')).toBeTruthy()
  })

  describe('подарочные сертификаты', () => {
    const certificate = (overrides = {}): ReturnType<typeof feedOrderItem> =>
      feedOrderItem({
        productName: 'Сертификат Lulu',
        productFaceValueCents: 300_000,
        productPriceCents: 300_000,
        quantity: 1,
        lineTotalCents: 300_000,
        ...overrides,
      })
    const goods = (): ReturnType<typeof feedOrderItem> =>
      feedOrderItem({
        productName: 'Тонер Heartleaf',
        productFaceValueCents: null,
        productPriceCents: 150_000,
        quantity: 1,
        lineTotalCents: 150_000,
      })

    it('строка-сертификат не предлагается целью, товары и вся заявка - да', async () => {
      const user = userEvent.setup()
      const order = feedAdminOrder({
        status: 'PENDING',
        items: [goods(), certificate()],
        discountKind: null,
        discountValue: null,
      })

      renderWidget(<AdminOrderDiscountDialog {...feedAdminOrderDiscountDialog()} order={order} />)
      await user.click(screen.getByRole('combobox', { name: 'Скидка на' }))

      expect(screen.getByRole('option', { name: 'Всю заявку' })).toBeTruthy()
      expect(screen.getByRole('option', { name: /Тонер Heartleaf/ })).toBeTruthy()
      expect(screen.queryByRole('option', { name: /Сертификат Lulu/ })).toBeNull()
    })

    it('у заявки из одних сертификатов нет и цели «Всю заявку»', () => {
      const order = feedAdminOrder({
        status: 'PENDING',
        items: [certificate()],
        discountKind: null,
        discountValue: null,
      })

      renderWidget(<AdminOrderDiscountDialog {...feedAdminOrderDiscountDialog()} order={order} />)

      expect(screen.queryByText('Всю заявку')).toBeNull()
      expect(screen.queryByText(/Сертификат Lulu/)).toBeNull()
    })

    it('скидку, что стоит на сертификате, можно снять, но не изменить', async () => {
      const onRemove = vi.fn()
      const user = userEvent.setup()
      const cert = certificate({ discountKind: 'PERCENT', discountValue: 10 })
      const order = feedAdminOrder({
        status: 'PENDING',
        items: [cert],
        discountKind: null,
        discountValue: null,
      })

      renderWidget(
        <AdminOrderDiscountDialog
          {...feedAdminOrderDiscountDialog()}
          order={order}
          onRemove={onRemove}
        />
      )

      expect(screen.getByText(/Сейчас: скидка 10%/)).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Изменить скидку' })).toBeDisabled()

      await user.click(screen.getByRole('button', { name: 'Снять скидку' }))

      expect(onRemove).toHaveBeenCalledWith(cert.id)
    })

    it('в режиме «только снять» нет полей, причины и «Скидка уже такая»', () => {
      const onDraftChange = vi.fn()
      const order = feedAdminOrder({
        status: 'PENDING',
        items: [certificate({ discountKind: 'PERCENT', discountValue: 10 })],
        discountKind: null,
        discountValue: null,
      })

      renderWidget(
        <AdminOrderDiscountDialog
          {...feedAdminOrderDiscountDialog()}
          order={order}
          onDraftChange={onDraftChange}
        />
      )

      expect(onDraftChange).toHaveBeenLastCalledWith(null)
      expect(screen.queryByText(/Скидка уже такая/)).toBeNull()
      expect(screen.queryByLabelText(/Размер/)).toBeNull()
      expect(screen.queryByLabelText(/Причина/)).toBeNull()
      expect(screen.getByText('Сумма заявки')).toBeTruthy()
    })

    it('сертификаты и старая скидка на заявку: «Всю заявку» есть, снять можно, изменить нет', async () => {
      const onRemove = vi.fn()
      const user = userEvent.setup()
      const order = feedAdminOrder({
        status: 'PENDING',
        items: [certificate()],
        discountKind: 'PERCENT',
        discountValue: 10,
        discountNote: null,
      })

      renderWidget(
        <AdminOrderDiscountDialog
          {...feedAdminOrderDiscountDialog()}
          order={order}
          onRemove={onRemove}
        />
      )

      expect(screen.getByRole('combobox', { name: 'Скидка на' })).toHaveTextContent('Всю заявку')
      expect(screen.getByRole('button', { name: 'Изменить скидку' })).toBeDisabled()

      await user.click(screen.getByRole('button', { name: 'Снять скидку' }))

      expect(onRemove).toHaveBeenCalledWith(null)
    })

    it('с сертификата на товар: поля пусты, дать скидку можно', async () => {
      const onDraftChange = vi.fn()
      const user = userEvent.setup()
      const cert = certificate({ discountKind: 'PERCENT', discountValue: 10 })
      const item = goods()
      const order = feedAdminOrder({
        status: 'PENDING',
        items: [cert, item],
        discountKind: null,
        discountValue: null,
      })

      renderWidget(
        <AdminOrderDiscountDialog
          {...feedAdminOrderDiscountDialog()}
          order={order}
          onDraftChange={onDraftChange}
        />
      )
      await user.click(screen.getByRole('combobox', { name: 'Скидка на' }))
      await user.click(screen.getByRole('option', { name: /Сертификат Lulu/ }))
      expect(screen.getByText(/можно только снять/)).toBeTruthy()

      await user.click(screen.getByRole('combobox', { name: 'Скидка на' }))
      await user.click(screen.getByRole('option', { name: /Тонер Heartleaf/ }))

      expect(screen.queryByText(/можно только снять/)).toBeNull()
      expect(screen.getByLabelText(/Размер, %/)).toHaveValue('')
      expect(screen.getByRole('button', { name: 'Дать скидку' })).toBeEnabled()

      await user.type(screen.getByLabelText(/Размер, %/), '5')

      expect(onDraftChange).toHaveBeenLastCalledWith({
        itemId: item.id,
        kind: 'PERCENT',
        value: 5,
      })
    })

    it('у заявки из одних сертификатов без скидок давать нечего', () => {
      const order = feedAdminOrder({
        status: 'PENDING',
        items: [certificate()],
        discountKind: null,
        discountValue: null,
      })

      renderWidget(<AdminOrderDiscountDialog {...feedAdminOrderDiscountDialog()} order={order} />)

      expect(screen.getByText('Скидку здесь дать не на что')).toBeTruthy()
      expect(screen.queryByRole('combobox', { name: 'Скидка на' })).toBeNull()
      expect(screen.getByRole('button', { name: 'Дать скидку' })).toBeDisabled()
    })

    it('если выбранная цель пропала после перечитывания заявки, берёт первую из списка', async () => {
      const user = userEvent.setup()
      const cert = certificate({ discountKind: 'PERCENT', discountValue: 10 })
      const item = goods()
      const order = feedAdminOrder({
        status: 'PENDING',
        items: [item, cert],
        discountKind: null,
        discountValue: null,
      })
      const props = feedAdminOrderDiscountDialog()
      const { rerender } = renderWidget(<AdminOrderDiscountDialog {...props} order={order} />)

      await user.click(screen.getByRole('combobox', { name: 'Скидка на' }))
      await user.click(screen.getByRole('option', { name: /Сертификат Lulu/ }))
      expect(screen.getByText(/можно только снять/)).toBeTruthy()

      rerender(
        <AdminOrderDiscountDialog
          {...props}
          order={{ ...order, items: [item, { ...cert, discountKind: null, discountValue: null }] }}
        />
      )

      expect(await screen.findByLabelText(/Размер, %/)).toHaveValue('')
      expect(screen.queryByText(/можно только снять/)).toBeNull()
      expect(screen.getByRole('combobox', { name: 'Скидка на' })).toHaveTextContent('Всю заявку')
    })
  })
})
