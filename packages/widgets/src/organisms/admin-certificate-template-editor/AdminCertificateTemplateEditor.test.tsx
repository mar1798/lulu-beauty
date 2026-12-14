import { fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { AdminCertificateTemplateEditor } from '.'
import { feedCertificateTemplate } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

const props = {
  onUploadImage: vi.fn(),
  onSaveBoxes: vi.fn(),
  onPreview: vi.fn(),
  onDelete: vi.fn(),
}

describe('AdminCertificateTemplateEditor', () => {
  it('без шаблона предлагает только загрузить картинку', () => {
    renderWidget(<AdminCertificateTemplateEditor {...props} template={null} />)

    expect(screen.getByRole('button', { name: 'Загрузить картинку' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Пример PDF' })).toBeNull()
  })

  it('рисует три рамки с образцами текста', () => {
    renderWidget(<AdminCertificateTemplateEditor {...props} template={feedCertificateTemplate()} />)

    expect(screen.getByLabelText('Рамка: Код')).toHaveTextContent('GIFT-XXXX-XXXX')
    expect(screen.getByLabelText('Рамка: Номинал')).toBeInTheDocument()
    expect(screen.getByLabelText('Рамка: Срок действия')).toHaveTextContent('31.12.2026')
  })

  it('стрелка двигает рамку, «Сохранить» отдаёт новые доли, «Пример PDF» ждёт сохранения', async () => {
    const onSaveBoxes = vi.fn()
    const template = feedCertificateTemplate()

    renderWidget(
      <AdminCertificateTemplateEditor {...props} onSaveBoxes={onSaveBoxes} template={template} />
    )

    expect(screen.getByRole('button', { name: 'Сохранить рамки' })).toBeDisabled()

    fireEvent.keyDown(screen.getByLabelText('Рамка: Код'), { key: 'ArrowRight' })

    expect(screen.getByRole('button', { name: 'Пример PDF' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить рамки' }))

    const saved = onSaveBoxes.mock.calls[0][0]

    expect(saved.code.x).toBeCloseTo(template.boxes.code.x + 0.005)
    expect(saved.faceValue).toEqual(template.boxes.faceValue)
  })

  it('Shift со стрелкой меняет размер, а рамка не выходит за картинку', () => {
    renderWidget(<AdminCertificateTemplateEditor {...props} template={feedCertificateTemplate()} />)
    const box = screen.getByLabelText('Рамка: Код')

    for (let i = 0; i < 200; i += 1) {
      fireEvent.keyDown(box, { key: 'ArrowRight', shiftKey: true })
    }

    // 0.2 + w не больше 1: ширина дошла до края и остановилась.
    expect(box.style.width).toBe('80%')
  })

  it('выравнивание меняет textAlign выбранной рамки', async () => {
    renderWidget(<AdminCertificateTemplateEditor {...props} template={feedCertificateTemplate()} />)
    const box = screen.getByRole('group', { name: 'Рамка: Код' })

    await userEvent.click(screen.getByRole('combobox', { name: /Выравнивание/ }))
    await userEvent.click(screen.getByRole('option', { name: 'По центру' }))
    expect(box).toHaveStyle({ textAlign: 'center' })

    await userEvent.click(screen.getByRole('combobox', { name: /Выравнивание/ }))
    await userEvent.click(screen.getByRole('option', { name: 'Справа' }))
    expect(box).toHaveStyle({ textAlign: 'right' })
  })

  it('«Пример PDF» зовёт обработчик, когда правок нет', async () => {
    const onPreview = vi.fn()

    renderWidget(
      <AdminCertificateTemplateEditor
        {...props}
        onPreview={onPreview}
        template={feedCertificateTemplate()}
      />
    )
    await userEvent.click(screen.getByRole('button', { name: 'Пример PDF' }))

    expect(onPreview).toHaveBeenCalledOnce()
  })

  it('архивный дизайн: правки и замена картинки недоступны', () => {
    renderWidget(
      <AdminCertificateTemplateEditor
        {...props}
        isReadOnly={true}
        template={feedCertificateTemplate()}
      />
    )

    expect(screen.getByRole('button', { name: 'Сохранить рамки' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Убрать шаблон' })).toBeNull()
  })
})
