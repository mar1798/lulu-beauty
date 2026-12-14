import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { type FC, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { AdminFaceValuesEditor } from '.'
import { feedAdminFaceValuesEditor } from '../../stories/feed'
import { newFaceValueRow } from '../../utils/faceValues'
import { renderWidget } from '../../testing/render'

describe('AdminFaceValuesEditor', () => {
  it('рендерится с фикстурой из feed', () => {
    const { container } = renderWidget(<AdminFaceValuesEditor {...feedAdminFaceValuesEditor()} />)

    expect(container.firstElementChild).not.toBeNull()
  })

  it('сохранённый номинал - текст без поля, новый - поле суммы', () => {
    renderWidget(<AdminFaceValuesEditor {...feedAdminFaceValuesEditor()} />)

    // Поле только у новой строки: у сохранённых суммы не правятся.
    expect(screen.getAllByRole('textbox')).toHaveLength(1)
    expect(screen.getByRole('textbox', { name: /Номинал, сом/ })).toHaveValue('1000')
    expect(screen.getAllByText('Сохранённый номинал')).toHaveLength(2)
  })

  it('переключение наличия у сохранённого меняет только наличие', async () => {
    const props = feedAdminFaceValuesEditor()
    const onChange = vi.fn()

    renderWidget(<AdminFaceValuesEditor {...props} onChange={onChange} />)

    await userEvent.click(screen.getAllByRole('switch')[0])

    expect(onChange).toHaveBeenCalledWith([
      { ...props.rows[0], inStock: false },
      ...props.rows.slice(1),
    ])
  })

  it('«убрать» вынимает строку, а последнюю убрать нельзя', async () => {
    const props = feedAdminFaceValuesEditor()
    const onChange = vi.fn()

    const { rerender } = renderWidget(<AdminFaceValuesEditor {...props} onChange={onChange} />)

    await userEvent.click(screen.getByRole('button', { name: /Убрать номинал 3.000 сом/ }))

    expect(onChange).toHaveBeenCalledWith(props.rows.slice(1))

    rerender(<AdminFaceValuesEditor {...props} rows={[props.rows[0]]} onChange={onChange} />)

    expect(screen.queryByRole('button', { name: /Убрать/ })).toBeNull()
  })

  it('«Добавить номинал» дописывает пустую строку', async () => {
    const props = feedAdminFaceValuesEditor()
    const onChange = vi.fn()

    renderWidget(<AdminFaceValuesEditor {...props} onChange={onChange} />)

    await userEvent.click(screen.getByRole('button', { name: 'Добавить номинал' }))

    const next = onChange.mock.calls[0][0]

    expect(next).toHaveLength(props.rows.length + 1)
    expect(next[next.length - 1]).toMatchObject({ faceValueCents: null, price: '', inStock: true })
  })

  it('показывает ошибку строки и ошибку списка', () => {
    renderWidget(
      <AdminFaceValuesEditor
        {...feedAdminFaceValuesEditor()}
        rowErrors={[null, null, 'Укажите сумму номинала']}
        error="Добавьте хотя бы один номинал"
      />
    )

    expect(screen.getByText('Укажите сумму номинала')).toBeInTheDocument()
    expect(screen.getByText('Добавьте хотя бы один номинал')).toBeInTheDocument()
  })

  it('у переключателя наличия в имени есть сумма строки', () => {
    renderWidget(<AdminFaceValuesEditor {...feedAdminFaceValuesEditor()} />)

    expect(screen.getAllByRole('switch')[0]).toHaveAccessibleName(/^В наличии: .*сом/)
    expect(screen.getAllByRole('switch')[2]).toHaveAccessibleName(/^В наличии: .*1.000/)
  })

  it('у новой строки без суммы в имени переключателя - номер строки', () => {
    const props = feedAdminFaceValuesEditor()

    renderWidget(
      <AdminFaceValuesEditor
        {...props}
        rows={[props.rows[0], { ...newFaceValueRow(), price: '' }]}
      />
    )

    expect(screen.getAllByRole('switch')[1]).toHaveAccessibleName('В наличии: строка 2')
  })

  it('поле суммы принимает только цифры', async () => {
    const props = feedAdminFaceValuesEditor()
    const onChange = vi.fn()

    renderWidget(
      <AdminFaceValuesEditor {...props} rows={[newFaceValueRow()]} onChange={onChange} />
    )

    const field = screen.getByRole('textbox', { name: /Номинал, сом/ })

    expect(field).toHaveAttribute('inputmode', 'numeric')

    await userEvent.type(field, '1 2,5')

    expect(onChange).toHaveBeenLastCalledWith([expect.objectContaining({ price: '5' })])
  })

  it('после «убрать» фокус уходит на строку, занявшую место', async () => {
    const props = feedAdminFaceValuesEditor()

    const Harness: FC = () => {
      const [rows, setRows] = useState(props.rows)

      return <AdminFaceValuesEditor rows={rows} onChange={setRows} />
    }

    renderWidget(<Harness />)

    await userEvent.click(screen.getByRole('button', { name: /Убрать номинал 3.000 сом/ }))

    // Убрана первая строка: фокус на первом элементе новой первой.
    expect(screen.getAllByRole('switch')[0]).toHaveFocus()

    await userEvent.click(screen.getByRole('button', { name: /Убрать строку 2/ }))

    // Убрана последняя: фокус на предпоследней, ставшей последней.
    expect(screen.getAllByRole('switch')[0]).toHaveFocus()
  })
})
