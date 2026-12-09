import { describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminArticlesPanel } from '.'
import { feedAdminArticlesPanel } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

describe('AdminArticlesPanel', () => {
  it('рендерится с фикстурой из feed', () => {
    const { container } = renderWidget(<AdminArticlesPanel {...feedAdminArticlesPanel()} />)

    expect(container.firstElementChild).not.toBeNull()
  })

  it('говорит, почему опубликованная статья закрыта от поисковиков', () => {
    renderWidget(<AdminArticlesPanel {...feedAdminArticlesPanel()} />)

    // Снятый товар не считается: живой один, а нужно два.
    expect(screen.getByText('/guides/primer-statyi · 1 товар · 1 категория')).toBeTruthy()
    expect(
      screen.getByText(/Опубликована, но закрыта от поисковиков: нужно минимум 2 товара/)
    ).toBeTruthy()
    expect(screen.getByText('Черновик: на сайте статьи нет')).toBeTruthy()
  })

  it('новая статья берёт адрес из заголовка и уходит со всеми полями', async () => {
    const onCreate = vi.fn()

    renderWidget(<AdminArticlesPanel {...feedAdminArticlesPanel()} onCreate={onCreate} />)
    await userEvent.click(screen.getByRole('button', { name: 'Новая статья' }))
    await userEvent.type(screen.getByLabelText('Заголовок'), 'Тест статьи')
    await userEvent.type(screen.getByLabelText('Текст статьи'), 'Абзац{enter}{enter}## Шаг')
    await userEvent.click(screen.getByRole('combobox', { name: 'Добавить категорию' }))
    await userEvent.click(screen.getByRole('option', { name: 'Уход за лицом / Тонеры' }))
    await userEvent.click(screen.getByRole('button', { name: 'Создать статью' }))

    expect(onCreate).toHaveBeenCalledWith({
      title: 'Тест статьи',
      slug: 'test-stati',
      lead: '',
      body: 'Абзац\n\n## Шаг',
      isPublished: false,
      productIds: [],
      categoryIds: ['c-1'],
    })
  })

  it('не публикует статью без вводки и текста', async () => {
    const onCreate = vi.fn()

    renderWidget(<AdminArticlesPanel {...feedAdminArticlesPanel()} onCreate={onCreate} />)
    await userEvent.click(screen.getByRole('button', { name: 'Новая статья' }))
    await userEvent.type(screen.getByLabelText('Заголовок'), 'Пусто')
    await userEvent.click(screen.getByRole('switch', { name: 'Опубликована' }))
    await userEvent.click(screen.getByRole('button', { name: 'Создать статью' }))

    expect(onCreate).not.toHaveBeenCalled()
    expect(screen.getByText('Чтобы опубликовать, нужна вводка')).toBeTruthy()
    expect(screen.getByText('Чтобы опубликовать, нужен текст')).toBeTruthy()
  })

  it('меняет порядок товаров стрелками и сохраняет его', async () => {
    const onUpdate = vi.fn()

    renderWidget(<AdminArticlesPanel {...feedAdminArticlesPanel()} onUpdate={onUpdate} />)
    await userEvent.click(
      screen.getByRole('button', { name: 'Изменить «Пример заголовка статьи»' })
    )
    await userEvent.click(screen.getByRole('button', { name: 'Поднять «Снятый товар»' }))
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))

    expect(onUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'article-published' }),
      expect.objectContaining({ productIds: ['p-2', 'p-1'], categoryIds: ['c-1'] })
    )
  })

  it('удаление отдаёт статью странице - подтверждение спрашивает она', async () => {
    const onDelete = vi.fn()

    renderWidget(<AdminArticlesPanel {...feedAdminArticlesPanel()} onDelete={onDelete} />)
    await userEvent.click(screen.getByRole('button', { name: 'Удалить «Черновик статьи»' }))

    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: 'article-draft' }))
  })
})
