import { describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import { ArticleIndex } from '.'
import { feedArticleIndex } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

describe('ArticleIndex', () => {
  it('рендерится с фикстурой из feed', () => {
    const { container } = renderWidget(<ArticleIndex {...feedArticleIndex()} />)

    expect(container.firstElementChild).not.toBeNull()
  })

  it('ведёт на страницу статьи и показывает дату и вводку', () => {
    const props = feedArticleIndex()

    renderWidget(<ArticleIndex {...props} />)

    const [first] = props.articles
    const link = screen.getByRole('link', { name: new RegExp(first.title) })

    expect(link.getAttribute('href')).toBe(`/guides/${first.slug}`)
    expect(link.querySelector('time')?.getAttribute('dateTime')).toBe(first.publishedAt)
    expect(link.textContent).toContain(first.lead)
  })
})
