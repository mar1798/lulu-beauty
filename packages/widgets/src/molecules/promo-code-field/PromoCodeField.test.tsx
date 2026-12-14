import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { PromoCodeField } from '.'
import { feedPromoCodeField } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

describe('PromoCodeField', () => {
  it('рендерится с фикстурой из feed', () => {
    const { container } = renderWidget(<PromoCodeField {...feedPromoCodeField()} />)

    expect(container.firstElementChild).not.toBeNull()
  })

  it('«Применить» заблокирована, пока поле пустое', () => {
    renderWidget(<PromoCodeField {...feedPromoCodeField()} />)

    expect(screen.getByRole('button', { name: 'Применить' })).toBeDisabled()
  })

  it('применяет введённый код кнопкой и по Enter, не отправляя форму оформления', async () => {
    const onApply = vi.fn()

    renderWidget(<PromoCodeField {...feedPromoCodeField()} value="K7M2XQ9R" onApply={onApply} />)
    await userEvent.click(screen.getByRole('button', { name: 'Применить' }))
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Промокод или сертификат' }),
      '{Enter}'
    )

    expect(onApply).toHaveBeenCalledTimes(2)
  })

  it('код из «Ваших промокодов» применяется одним нажатием', async () => {
    const onPickOption = vi.fn()

    renderWidget(<PromoCodeField {...feedPromoCodeField()} onPickOption={onPickOption} />)
    await userEvent.click(screen.getByRole('button', { name: /P4TN8W3B/ }))

    expect(onPickOption).toHaveBeenCalledWith('P4TN8W3B')
  })

  it('показывает ошибку проверки', () => {
    renderWidget(<PromoCodeField {...feedPromoCodeField()} error="Срок кода истёк" />)

    expect(screen.getByText('Срок кода истёк')).toBeInTheDocument()
  })

  it('принятый код заменяет поле строкой со скидкой и кнопкой «Убрать»', async () => {
    const onRemove = vi.fn()

    renderWidget(
      <PromoCodeField
        {...feedPromoCodeField()}
        onRemove={onRemove}
        applied={{ code: 'K7M2XQ9R', discountCents: 52_000, description: 'Скидка 15%' }}
      />
    )

    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getByText('Промокод K7M2XQ9R')).toBeInTheDocument()
    expect(screen.getByText(/Скидка: -520 сом/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Убрать' }))
    expect(onRemove).toHaveBeenCalledOnce()
  })

  it('принятый сертификат - вторая строка с суммой и кнопкой «Снять», поле остаётся для промокода', async () => {
    const onRemoveCertificate = vi.fn()

    renderWidget(
      <PromoCodeField
        {...feedPromoCodeField()}
        appliedCertificate={{ code: 'GIFT-ABCD-EFGH', amountCents: 150_000 }}
        onRemoveCertificate={onRemoveCertificate}
      />
    )

    expect(screen.getByText('Сертификат GIFT-ABCD-EFGH')).toBeInTheDocument()
    expect(screen.getByText(/Оплатит: 1\s?500 сом/)).toBeInTheDocument()
    expect(screen.getByRole('textbox')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Снять' }))
    expect(onRemoveCertificate).toHaveBeenCalledOnce()
  })

  it('когда заняты оба слота, поля ввода нет', () => {
    renderWidget(
      <PromoCodeField
        {...feedPromoCodeField()}
        applied={{ code: 'K7M2XQ9R', discountCents: 0, description: 'Подарок' }}
        appliedCertificate={{ code: 'GIFT-ABCD-EFGH', amountCents: 150_000 }}
      />
    )

    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getByRole('button', { name: 'Убрать' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Снять' })).toBeInTheDocument()
  })

  it('заявка с промокодом и свободным слотом сертификата: подборки промокодов нет', () => {
    renderWidget(
      <PromoCodeField
        {...feedPromoCodeField()}
        applied={{ code: 'K7M2XQ9R', discountCents: 52_000, description: 'Скидка 15%' }}
        appliedCertificate={null}
        options={[]}
        allCodesHref={undefined}
      />
    )

    expect(screen.getByRole('textbox', { name: 'Промокод или сертификат' })).toBeInTheDocument()
    expect(screen.queryByText('Ваши промокоды')).toBeNull()
    expect(screen.queryByText('Все мои промокоды')).toBeNull()
  })
})
