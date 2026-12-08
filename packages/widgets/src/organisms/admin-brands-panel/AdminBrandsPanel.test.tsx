import { describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminBrandsPanel } from '.'
import { feedAdminBrandsPanel } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

describe('AdminBrandsPanel', () => {
  it('рендерится с фикстурой из feed', () => {
    const { container } = renderWidget(<AdminBrandsPanel {...feedAdminBrandsPanel()} />)

    expect(container.firstElementChild).not.toBeNull()
  })

  it('показывает русские написания и число товаров', () => {
    renderWidget(<AdminBrandsPanel {...feedAdminBrandsPanel()} />)

    expect(screen.getByText('По-русски: Б Лаб, Би Лаб')).toBeTruthy()
    expect(screen.getByText('/b-lab · 3 товара')).toBeTruthy()
  })

  it('поиск находит бренд и по русскому написанию', async () => {
    renderWidget(<AdminBrandsPanel {...feedAdminBrandsPanel()} />)
    await userEvent.type(screen.getByRole('searchbox'), 'би лаб')

    expect(screen.getByText('B:Lab')).toBeTruthy()
    expect(screen.queryByText('Centellian24')).toBeNull()
  })

  it('отправляет написания списком, без пустых и лишних пробелов', async () => {
    const onUpdate = vi.fn()

    renderWidget(<AdminBrandsPanel {...feedAdminBrandsPanel()} onUpdate={onUpdate} />)
    await userEvent.click(screen.getByRole('button', { name: 'Изменить «B:Lab»' }))

    const field = screen.getByLabelText('Как пишут по-русски')
    await userEvent.clear(field)
    await userEvent.type(field, ' Б Лаб ,  Би  Лаб,, Билаб ')
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить бренд' }))

    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ id: 'brand-b-lab' }), {
      name: 'B:Lab',
      slug: 'b-lab',
      altNames: ['Б Лаб', 'Би Лаб', 'Билаб'],
      aliases: [],
      description:
        'Фактический текст владельца о бренде: два-четыре предложения для страницы бренда.',
    })
  })

  it('не даёт сохранить адрес с кириллицей', async () => {
    renderWidget(<AdminBrandsPanel {...feedAdminBrandsPanel()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Изменить «B:Lab»' }))

    const slug = screen.getByLabelText('Адрес (slug)')
    await userEvent.clear(slug)
    await userEvent.type(slug, 'би-лаб')

    expect(screen.getByText('Только латиница, цифры и дефис: например, b-lab')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Сохранить бренд' })).toHaveProperty('disabled', true)
  })

  it('сливает опечатку в выбранный бренд', async () => {
    const onMerge = vi.fn()
    const props = feedAdminBrandsPanel()

    renderWidget(<AdminBrandsPanel {...props} onMerge={onMerge} />)
    await userEvent.click(
      screen.getByRole('button', { name: 'Слить «Centelian24» с другим брендом' })
    )
    await userEvent.click(screen.getByRole('combobox', { name: 'Слить «Centelian24» в' }))
    await userEvent.click(screen.getByRole('option', { name: 'Centellian24' }))
    await userEvent.click(screen.getByRole('button', { name: 'Слить бренды' }))

    expect(onMerge).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'brand-centelian' }),
      expect.objectContaining({ id: 'brand-centellian' })
    )
  })

  it('показывает, есть ли текст для страницы бренда', () => {
    renderWidget(<AdminBrandsPanel {...feedAdminBrandsPanel()} />)

    expect(screen.getAllByText('Текст страницы бренда: есть')).toHaveLength(1)
    expect(screen.getAllByText('Текст страницы бренда: нет')).toHaveLength(2)
  })

  it('отправляет текст страницы бренда и стирает его пустым полем', async () => {
    const onUpdate = vi.fn()

    renderWidget(<AdminBrandsPanel {...feedAdminBrandsPanel()} onUpdate={onUpdate} />)
    await userEvent.click(screen.getByRole('button', { name: 'Изменить «B:Lab»' }))
    await userEvent.clear(screen.getByLabelText('Текст для страницы бренда'))
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить бренд' }))

    expect(onUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'brand-b-lab' }),
      expect.objectContaining({ description: '' })
    )
  })
})
