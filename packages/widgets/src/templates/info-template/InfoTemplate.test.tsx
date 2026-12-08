import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import { InfoTemplate } from '.'
import { AppLink } from '../../atoms/app-link'
import { Text } from '../../atoms/text'
import { feedInfoTemplate } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

describe('InfoTemplate', () => {
  it('рендерится с фикстурой из feed', () => {
    const { container } = renderWidget(<InfoTemplate {...feedInfoTemplate()} />)

    expect(container.firstElementChild).not.toBeNull()
  })

  it('один h1, разделы - h2 с якорем из id, без нумерации', () => {
    // Якорь нужен подвалу: ссылка «Оплата» ведёт на `/delivery#payment`.
    renderWidget(<InfoTemplate {...feedInfoTemplate()} />)

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    const payment = screen.getByRole('heading', { level: 2, name: 'Оплата' })
    expect(payment.id).toBe('payment')
    expect(screen.getByRole('region', { name: 'Оплата' })).toBeInTheDocument()
  })

  it('сводка - список терминов: подпись и значение парой', () => {
    const { container } = renderWidget(<InfoTemplate {...feedInfoTemplate()} />)

    const terms = Array.from(container.querySelectorAll('dl dt')).map(node => node.textContent)
    const values = Array.from(container.querySelectorAll('dl dd')).map(node => node.textContent)
    expect(terms).toEqual(['Куда', 'Срок'])
    expect(values[0]).toBe('Бишкек, регионы Кыргызстана, Казахстан')
  })

  it('без сводки списка терминов нет', () => {
    const { container } = renderWidget(<InfoTemplate {...feedInfoTemplate()} facts={[]} />)

    expect(container.querySelector('dl')).toBeNull()
  })

  it('строку рисует абзацем, массив - списком, элемент - как передали', () => {
    renderWidget(
      <InfoTemplate
        {...feedInfoTemplate()}
        sections={[
          {
            id: 'mixed',
            title: 'Смешанный раздел',
            body: [
              'Абзац',
              ['первый', 'второй'],
              <Text key="link">
                Ссылка на <AppLink href="/contacts">контакты</AppLink>
              </Text>,
            ],
          },
        ]}
      />
    )

    const section = screen.getByRole('region', { name: 'Смешанный раздел' })
    expect(within(section).getAllByRole('listitem')).toHaveLength(2)
    expect(within(section).getByText('Абзац')).toBeInTheDocument()
    expect(within(section).getByRole('link', { name: 'контакты' })).toHaveAttribute(
      'href',
      '/contacts'
    )
  })

  it('крошки и приписка встают в свои слоты', () => {
    renderWidget(
      <InfoTemplate
        {...feedInfoTemplate()}
        breadcrumbs={<nav aria-label="Хлебные крошки" />}
        footer={<span>Вопросы - в Instagram</span>}
      />
    )

    expect(screen.getByRole('navigation', { name: 'Хлебные крошки' })).toBeInTheDocument()
    expect(screen.getByText('Вопросы - в Instagram').closest('footer')).not.toBeNull()
  })
})
