import { describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminCategoriesPanel } from '.'
import { feedAdminCategoriesPanel } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

/**
 * Базовый smoke-тест: компонент рендерится с той же фикстурой, что и стори.
 * Осмысленные проверки (поведение, форматирование, доступность) дописываются
 * сюда же — чисто презентационным компонентам хватает этого теста и Storybook.
 */
describe('AdminCategoriesPanel', () => {
  it('рендерится с фикстурой из feed', () => {
    const { container } = renderWidget(<AdminCategoriesPanel {...feedAdminCategoriesPanel()} />)

    expect(container.firstElementChild).not.toBeNull()
  })

  it('поиск оставляет в списке только совпавшие категории', async () => {
    const props = feedAdminCategoriesPanel()
    const [first, second] = props.categories

    renderWidget(<AdminCategoriesPanel {...props} />)
    await userEvent.type(screen.getByRole('searchbox'), first?.slug ?? '')

    expect(screen.getByText(first?.name ?? '')).toBeTruthy()
    expect(screen.queryByText(second?.name ?? '')).toBeNull()
  })

  /* «Категорий нет» и «по запросу ничего» — разные новости и разные действия. */
  it('пустой результат поиска не выдаёт себя за пустой каталог категорий', async () => {
    renderWidget(<AdminCategoriesPanel {...feedAdminCategoriesPanel()} />)
    await userEvent.type(screen.getByRole('searchbox'), 'ничего-такого-нет')

    expect(screen.getByText(/ничего не нашлось/)).toBeTruthy()
    expect(screen.queryByText(/Категорий пока нет/)).toBeNull()
  })

  /*
    Раньше негодный слаг только гасил кнопку «Добавить», и в форме из двух полей
    было не видно, какое из них не нравится.
  */
  it('называет негодный слаг вместо молчаливой блокировки кнопки', async () => {
    const onCreate = vi.fn()

    renderWidget(<AdminCategoriesPanel {...feedAdminCategoriesPanel()} onCreate={onCreate} />)

    const names = screen.getAllByLabelText('Название')
    const slugs = screen.getAllByLabelText('Адрес (slug)')
    await userEvent.type(names[names.length - 1], 'Тонеры')
    await userEvent.clear(slugs[slugs.length - 1])
    await userEvent.type(slugs[slugs.length - 1], 'Tonery!')
    await userEvent.click(screen.getByRole('button', { name: 'Добавить' }))

    expect(onCreate).not.toHaveBeenCalled()
    expect(screen.getByText('Только латиница, цифры и дефис: например, tonery')).toBeTruthy()
  })

  /* Название транслитерируется в слаг само — русское имя не повод для ошибки. */
  it('заводит категорию по одному только названию', async () => {
    const onCreate = vi.fn()

    renderWidget(<AdminCategoriesPanel {...feedAdminCategoriesPanel()} onCreate={onCreate} />)

    const names = screen.getAllByLabelText('Название')
    await userEvent.type(names[names.length - 1], 'Тонеры')
    await userEvent.click(screen.getByRole('button', { name: 'Добавить' }))

    expect(onCreate).toHaveBeenCalledWith({ name: 'Тонеры', slug: 'tonery', parentId: null })
  })

  it('заводит подкатегорию в выбранном разделе', async () => {
    const onCreate = vi.fn()
    const props = feedAdminCategoriesPanel()
    const section = props.categories[0]

    renderWidget(<AdminCategoriesPanel {...props} onCreate={onCreate} />)

    const names = screen.getAllByLabelText('Название')
    await userEvent.type(names[names.length - 1], 'Пенки')
    await userEvent.click(screen.getByRole('combobox', { name: 'Раздел' }))
    await userEvent.click(screen.getByRole('option', { name: section.name }))
    await userEvent.click(screen.getByRole('button', { name: 'Добавить' }))

    expect(onCreate).toHaveBeenCalledWith({ name: 'Пенки', slug: 'penki', parentId: section.id })
  })

  /* Вложенность одна: в разделе нельзя выбрать подкатегорию. */
  it('предлагает в разделы только категории верхнего уровня', async () => {
    renderWidget(<AdminCategoriesPanel {...feedAdminCategoriesPanel()} />)
    await userEvent.click(screen.getByRole('combobox', { name: 'Раздел' }))

    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual([
      'Без раздела',
      'Уход за кожей',
      'Макияж',
      'Волосы',
    ])
  })

  it('показывает подкатегории сразу под их разделом', () => {
    renderWidget(<AdminCategoriesPanel {...feedAdminCategoriesPanel()} />)

    const names = ['Уход за кожей', 'Умывашки', 'Тонеры', 'Макияж', 'Волосы']
    const positions = names.map(name => document.body.textContent?.indexOf(name) ?? -1)

    expect(positions.every(position => position !== -1)).toBe(true)
    expect([...positions].sort((left, right) => left - right)).toEqual(positions)
  })

  it('не даёт поставить в раздел категорию, у которой есть подкатегории', async () => {
    const props = feedAdminCategoriesPanel()

    renderWidget(<AdminCategoriesPanel {...props} />)
    await userEvent.click(
      screen.getByRole('button', { name: `Изменить «${props.categories[0].name}»` })
    )

    const [editParent] = screen.getAllByRole('combobox', { name: 'Раздел' })
    expect(editParent).toBeDisabled()
  })
  it('сохраняет текст страницы категории правкой строки', async () => {
    const onUpdate = vi.fn()
    const props = feedAdminCategoriesPanel()
    const category = props.categories[1]

    renderWidget(<AdminCategoriesPanel {...props} onUpdate={onUpdate} />)
    await userEvent.click(screen.getByRole('button', { name: `Изменить «${category.name}»` }))
    await userEvent.type(
      screen.getByLabelText('Текст для страницы категории'),
      '  Что это и как выбрать.  '
    )
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить категорию' }))

    expect(onUpdate).toHaveBeenCalledWith(category, {
      name: category.name,
      slug: category.slug,
      parentId: category.parentId,
      description: 'Что это и как выбрать.',
    })
  })

  it('показывает в списке, есть ли у категории текст', () => {
    renderWidget(<AdminCategoriesPanel {...feedAdminCategoriesPanel()} />)

    expect(screen.getAllByText('Текст страницы: есть')).toHaveLength(1)
    expect(screen.getAllByText('Текст страницы: нет').length).toBeGreaterThan(0)
  })
})
