import { fireEvent } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AdminOrdersTable, adminOrderNumber } from '.'
import { formatPrice } from '../../atoms/price'
import { feedAdminOrder, feedAdminOrdersTable, feedOrderItem } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

/**
 * Базовый smoke-тест: компонент рендерится с той же фикстурой, что и стори.
 * Осмысленные проверки (поведение, форматирование, доступность) дописываются
 * сюда же — чисто презентационным компонентам хватает этого теста и Storybook.
 */
describe('AdminOrdersTable', () => {
  it('рендерится с фикстурой из feed', () => {
    const { container } = renderWidget(<AdminOrdersTable {...feedAdminOrdersTable()} />)

    expect(container.firstElementChild).not.toBeNull()
  })

  it('показывает итоги из `summary`, а не считает их по строкам страницы', () => {
    const { getByText } = renderWidget(<AdminOrdersTable {...feedAdminOrdersTable()} />)

    expect(getByText('Итого: 42 заявки')).toBeTruthy()
    expect(getByText('118 товаров')).toBeTruthy()
  })

  it('без `summary` строки итогов нет', () => {
    const { container } = renderWidget(
      <AdminOrdersTable {...feedAdminOrdersTable()} summary={undefined} />
    )

    expect(container.querySelector('tfoot')).toBeNull()
  })

  it('метит чек на проверке и неоплаченные, а оплату показывает статусом', () => {
    const orders = [
      feedAdminOrder({ status: 'AWAITING_PAYMENT', hasReceipt: true }),
      feedAdminOrder({ status: 'CONFIRMED', paidAt: new Date().toISOString() }),
      feedAdminOrder({ status: 'AWAITING_PAYMENT' }),
    ]
    const { getAllByText, queryByText } = renderWidget(
      <AdminOrdersTable {...feedAdminOrdersTable()} orders={orders} />
    )

    expect(getAllByText('Чек на проверке')).toHaveLength(1)
    expect(getAllByText('Не оплачено')).toHaveLength(1)
    expect(queryByText('Оплачено')).toBeNull()
  })

  it('«Написать через бота» зовёт обработчик, а без привязки к боту недоступна', () => {
    const onMessage = vi.fn()
    const linked = feedAdminOrder({ canMessage: true })
    const unlinked = feedAdminOrder({ canMessage: false })
    const { getAllByRole } = renderWidget(
      <AdminOrdersTable
        {...feedAdminOrdersTable()}
        orders={[linked, unlinked]}
        onMessage={onMessage}
      />
    )

    const [first, second] = getAllByRole('button', {
      name: /Написать покупателю заявки № .* через бота/,
    })
    fireEvent.click(first)
    fireEvent.click(second)

    expect(onMessage).toHaveBeenCalledTimes(1)
    expect(onMessage).toHaveBeenCalledWith(linked)
    expect(second.getAttribute('aria-disabled')).toBe('true')
  })

  it('«Изменить состав» доступна до оплаты включительно', () => {
    const onEdit = vi.fn()
    const statuses = [
      'PENDING',
      'AWAITING_PAYMENT',
      'CONFIRMED',
      'READY',
      'CANCELLED_BY_OWNER',
    ] as const
    const orders = statuses.map(status => feedAdminOrder({ status }))
    const { getAllByRole } = renderWidget(
      <AdminOrdersTable {...feedAdminOrdersTable()} orders={orders} onEdit={onEdit} />
    )

    const buttons = getAllByRole('button', { name: /Изменить состав заявки № / })
    buttons.forEach(button => {
      fireEvent.click(button)
    })

    expect(onEdit.mock.calls.map(([order]) => order)).toEqual(orders.slice(0, 3))
    expect(buttons.map(button => button.getAttribute('aria-disabled'))).toEqual([
      null,
      null,
      null,
      'true',
      'true',
    ])
  })

  it('в раскрытой заявке показывает адрес и получение из профиля, пустые — пропускает', () => {
    const withDelivery = feedAdminOrder({
      customerDeliveryAddress: 'Бишкек, Киевская 10\nкв. 5',
      customerDeliveryNote: 'Самовывоз',
    })
    const without = feedAdminOrder({ customerDeliveryAddress: null, customerDeliveryNote: null })
    const { getAllByRole, getByText, queryAllByText } = renderWidget(
      <AdminOrdersTable {...feedAdminOrdersTable()} orders={[withDelivery, without]} />
    )

    // До раскрытия адреса не видно: он в составе, а не в строке.
    expect(queryAllByText(/Адрес доставки:/)).toHaveLength(0)

    for (const toggle of getAllByRole('button', { expanded: false })) {
      fireEvent.click(toggle)
    }

    expect(queryAllByText(/Адрес доставки:/)).toHaveLength(1)
    expect(getByText(/Адрес доставки: Бишкек, Киевская 10/)).toBeInTheDocument()
    expect(getByText('Получение: Самовывоз')).toBeInTheDocument()
  })

  it('скидка — только до оплаты, и заявка со скидкой помечена', () => {
    const onDiscount = vi.fn()
    const pending = feedAdminOrder({ status: 'PENDING' })
    const paid = feedAdminOrder({ status: 'CONFIRMED' })
    const discounted = feedAdminOrder({
      status: 'AWAITING_PAYMENT',
      totalCents: 100,
      subtotalCents: 200,
    })
    const { getByRole, getByText } = renderWidget(
      <AdminOrdersTable
        {...feedAdminOrdersTable()}
        orders={[pending, paid, discounted]}
        onDiscount={onDiscount}
      />
    )

    fireEvent.click(
      getByRole('button', {
        name: new RegExp(`Скидка по заявке № ${adminOrderNumber(pending.id)}`),
      })
    )
    expect(onDiscount).toHaveBeenCalledWith(pending)

    fireEvent.click(
      getByRole('button', { name: new RegExp(`Скидка по заявке № ${adminOrderNumber(paid.id)}`) })
    )
    expect(onDiscount).toHaveBeenCalledTimes(1)

    expect(getByText('Со скидкой')).toBeTruthy()
  })

  it('заявка из одних сертификатов - «Скидка» недоступна, пока нет скидки, которую снять', () => {
    const onDiscount = vi.fn()
    const certificate = (overrides = {}): ReturnType<typeof feedOrderItem> =>
      feedOrderItem({ productFaceValueCents: 300_000, ...overrides })
    const plain = feedAdminOrder({
      status: 'PENDING',
      items: [certificate()],
      discountKind: null,
      discountValue: null,
    })
    const withDiscount = feedAdminOrder({
      status: 'PENDING',
      items: [certificate({ discountKind: 'PERCENT', discountValue: 10 })],
      discountKind: null,
      discountValue: null,
    })
    const { getByRole } = renderWidget(
      <AdminOrdersTable
        {...feedAdminOrdersTable()}
        orders={[plain, withDiscount]}
        onDiscount={onDiscount}
      />
    )

    const button = (id: string): HTMLElement =>
      getByRole('button', { name: new RegExp(`Скидка по заявке № ${adminOrderNumber(id)}`) })

    fireEvent.click(button(plain.id))
    expect(onDiscount).not.toHaveBeenCalled()
    expect(button(plain.id).getAttribute('aria-disabled')).toBe('true')
    expect(
      getByRole('button', {
        name: `Скидка по заявке № ${adminOrderNumber(plain.id)} - В заявке только подарочные сертификаты - скидку на неё не дают`,
      })
    ).toBeTruthy()

    fireEvent.click(button(withDiscount.id))
    expect(onDiscount).toHaveBeenCalledWith(withDiscount)
  })

  it('после оплаты причина недоступности - статус, а не сертификаты', () => {
    const paid = feedAdminOrder({
      status: 'CONFIRMED',
      items: [feedOrderItem({ productFaceValueCents: 300_000 })],
      discountKind: null,
      discountValue: null,
    })
    const { getByRole } = renderWidget(
      <AdminOrdersTable {...feedAdminOrdersTable()} orders={[paid]} onDiscount={vi.fn()} />
    )

    expect(
      getByRole('button', {
        name: `Скидка по заявке № ${adminOrderNumber(paid.id)} - Скидку можно дать только до оплаты`,
      })
    ).toBeTruthy()
  })

  it('в раскрытом составе — скидка строки и скидка заявки с причинами', () => {
    const order = feedAdminOrder({
      items: [
        feedOrderItem({
          // Количество задано явно: фикстура берёт его из seeded faker, и «1 товар» ниже зависел бы от числа вызовов до неё.
          quantity: 1,
          lineTotalCents: 20_000,
          discountKind: 'PERCENT',
          discountValue: 10,
          discountNote: 'Помятая коробка',
          discountCents: 2_000,
        }),
      ],
      discountKind: 'AMOUNT',
      discountValue: 1_000,
      discountNote: 'Акция',
      discountCents: 1_000,
    })
    const { getByRole, getByText } = renderWidget(
      <AdminOrdersTable {...feedAdminOrdersTable()} orders={[order]} />
    )

    fireEvent.click(getByRole('button', { name: '1 товар' }))

    expect(getByText('Скидка 10% - Помятая коробка')).toBeTruthy()
    expect(
      getByText(`Скидка на заявку ${formatPrice(1_000)}: -${formatPrice(1_000)} - Акция`)
    ).toBeTruthy()
  })

  it('заявка в акции помечена, а раскрытая показывает акции, подарки и выданные коды', () => {
    const { getAllByRole, getByText } = renderWidget(
      <AdminOrdersTable {...feedAdminOrdersTable()} />
    )

    expect(getByText('Акция')).toBeTruthy()

    const toggle = getAllByRole('button', { expanded: false }).at(-1)

    fireEvent.click(toggle as HTMLElement)

    expect(getByText(/Весенняя распродажа: -150 сом/)).toBeTruthy()
    expect(getByText(/Mystery box \(свободный подарок\)/)).toBeTruthy()
    expect(getByText(/K7M2QX9P - активен/)).toBeTruthy()
  })

  it('сертификат в заявке: код, сумма и «К переводу», а скидка недоступна', () => {
    const onDiscount = vi.fn()
    const order = feedAdminOrder({
      status: 'PENDING',
      totalCents: 100_000,
      subtotalCents: 100_000,
      certificate: { code: 'GC-ABCD-1234', amountCents: 30_000 },
    })
    const over = feedAdminOrder({
      status: 'PENDING',
      totalCents: 20_000,
      subtotalCents: 20_000,
      certificate: { code: 'GC-OVER-0000', amountCents: 50_000 },
    })
    const { getByRole, getByText } = renderWidget(
      <AdminOrdersTable
        {...feedAdminOrdersTable()}
        orders={[order, over]}
        onDiscount={onDiscount}
      />
    )

    for (const toggle of document.querySelectorAll('button[aria-expanded="false"]')) {
      fireEvent.click(toggle)
    }

    expect(getByText(/Оплачено сертификатом GC-ABCD-1234: /)).toBeInTheDocument()
    expect(getByText(/Оплачено сертификатом GC-ABCD-1234/).textContent).toContain(
      `К переводу: ${formatPrice(70_000)}`
    )
    const overText = getByText(/Оплачено сертификатом GC-OVER-0000/).textContent
    expect(overText).toContain(`К переводу: ${formatPrice(0)}`)
    expect(overText).not.toContain('К переводу: -')

    const button = getByRole('button', {
      name: `Скидка по заявке № ${adminOrderNumber(order.id)} - В заявке подарочный сертификат - скидки не действуют`,
    })
    fireEvent.click(button)
    expect(onDiscount).not.toHaveBeenCalled()
  })
})
