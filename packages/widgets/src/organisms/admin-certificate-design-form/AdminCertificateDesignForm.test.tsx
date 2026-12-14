import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { AdminCertificateDesignForm } from '.'
import { feedAdminCertificateDesignForm, feedCertificateDesign } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

describe('AdminCertificateDesignForm', () => {
  it('рендерится с фикстурой из feed', () => {
    const { container } = renderWidget(
      <AdminCertificateDesignForm {...feedAdminCertificateDesignForm()} />
    )

    expect(container.firstElementChild).not.toBeNull()
  })

  it('без бренда, категории, объёма и штрихкода', () => {
    renderWidget(<AdminCertificateDesignForm {...feedAdminCertificateDesignForm()} />)

    expect(screen.queryByLabelText(/Производитель/)).toBeNull()
    expect(screen.queryByLabelText(/Категория/)).toBeNull()
    expect(screen.queryByLabelText(/Объём/)).toBeNull()
    expect(screen.queryByLabelText(/Штрихкод/)).toBeNull()
  })

  it('адрес подставляется из названия, пока его не правили руками', async () => {
    renderWidget(<AdminCertificateDesignForm {...feedAdminCertificateDesignForm()} />)

    await userEvent.type(screen.getByLabelText(/^Название$/), 'Сертификат')

    expect(screen.getByLabelText(/Адрес \(slug\)/)).toHaveValue('sertifikat')
  })

  it('пустая форма не уходит: ошибки названия, адреса и номинала', async () => {
    const onSubmit = vi.fn()

    renderWidget(
      <AdminCertificateDesignForm {...feedAdminCertificateDesignForm()} onSubmit={onSubmit} />
    )

    await userEvent.click(screen.getByRole('button', { name: 'Создать дизайн' }))

    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByText('Укажите название')).toBeInTheDocument()
    expect(screen.getByText('Укажите сумму номинала')).toBeInTheDocument()
  })

  it('новый дизайн уходит с номиналом в копейках, без id', async () => {
    const onSubmit = vi.fn()

    renderWidget(
      <AdminCertificateDesignForm {...feedAdminCertificateDesignForm()} onSubmit={onSubmit} />
    )

    await userEvent.type(screen.getByLabelText(/^Название$/), 'Весна')
    await userEvent.type(screen.getByLabelText(/Номинал, сом/), '3000')
    await userEvent.click(screen.getByRole('button', { name: 'Создать дизайн' }))

    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      name: 'Весна',
      slug: 'vesna',
      faceValues: [{ faceValueCents: 300000, inStock: true }],
      images: [],
    })
  })

  it('сохранённый дизайн уходит с id номиналов и новым номиналом без id', async () => {
    const design = feedCertificateDesign()
    const onSubmit = vi.fn()

    renderWidget(
      <AdminCertificateDesignForm
        {...feedAdminCertificateDesignForm()}
        design={design}
        onSubmit={onSubmit}
      />
    )

    await userEvent.click(screen.getByRole('button', { name: 'Добавить номинал' }))
    await userEvent.type(screen.getByLabelText(/Номинал, сом/), '7000')
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))

    const { faceValues } = onSubmit.mock.calls[0][0]

    expect(faceValues).toHaveLength(4)
    expect(faceValues[0]).toEqual({
      id: design.faceValues[0].id,
      faceValueCents: design.faceValues[0].faceValueCents,
      inStock: true,
    })
    expect(faceValues[3]).toEqual({ faceValueCents: 700000, inStock: true })
  })

  it('номинал, совпавший с сохранённым, - ошибка у строки', async () => {
    const onSubmit = vi.fn()

    renderWidget(
      <AdminCertificateDesignForm
        {...feedAdminCertificateDesignForm()}
        design={feedCertificateDesign()}
        onSubmit={onSubmit}
      />
    )

    await userEvent.click(screen.getByRole('button', { name: 'Добавить номинал' }))
    await userEvent.type(screen.getByLabelText(/Номинал, сом/), '3000')
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))

    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByText('Такой номинал уже есть - оставьте одну строку')).toBeInTheDocument()
  })

  it('показывает ошибку сервера и слот footer', () => {
    renderWidget(
      <AdminCertificateDesignForm
        {...feedAdminCertificateDesignForm()}
        error="Адрес занят"
        footer={<button type="button">В архив</button>}
      />
    )

    expect(screen.getByText('Адрес занят')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'В архив' })).toBeInTheDocument()
  })

  it('архивный дизайн: поля отключены, «Сохранить» нет, фото без управления', () => {
    renderWidget(
      <AdminCertificateDesignForm
        {...feedAdminCertificateDesignForm()}
        design={feedCertificateDesign({ deletedAt: new Date().toISOString() })}
        images={[
          {
            id: 'img-1',
            url: '/a.webp',
            alt: 'Фото',
            sortOrder: 0,
            isPrimary: true,
            volumesMl: [],
            shades: [],
          },
        ]}
        isReadOnly={true}
        footer={<button type="button">Восстановить</button>}
      />
    )

    expect(screen.getByLabelText(/^Название$/)).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Сохранить' })).toBeNull()
    expect(screen.getByRole('img', { name: 'Фото' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Восстановить' })).toBeEnabled()
  })
})
