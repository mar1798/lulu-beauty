import { describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import { ArticleBody } from '.'
import { feedArticleBody } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

describe('ArticleBody', () => {
  it('рендерится с фикстурой из feed', () => {
    const { container } = renderWidget(<ArticleBody {...feedArticleBody()} />)

    expect(container.firstElementChild).not.toBeNull()
  })

  it('рисует подзаголовки h2, абзацы и списки', () => {
    const { container } = renderWidget(
      <ArticleBody body={'Вступление\n\n## Шаг первый\n- тонер\n- крем'} />
    )

    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Шаг первый')
    expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual(['тонер', 'крем'])
    expect(container.querySelector('p')?.textContent).toBe('Вступление')
  })

  it('HTML из текста выводится буквами, а не разметкой', () => {
    const { container } = renderWidget(
      <ArticleBody body={'<img src=x onerror="alert(1)"><script>alert(2)</script>'} />
    )

    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('script')).toBeNull()
    expect(container.textContent).toContain('<script>alert(2)</script>')
  })
})
