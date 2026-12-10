import { describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import { Footer } from '.'
import { AppLink } from '../../atoms/app-link'
import { feedFooter } from '../../stories/feed'
import * as styles from './Footer.css'
import { renderWidget } from '../../testing/render'

/**
 * Базовый smoke-тест: компонент рендерится с той же фикстурой, что и стори.
 * Осмысленные проверки (поведение, форматирование, доступность) дописываются
 * сюда же — чисто презентационным компонентам хватает этого теста и Storybook.
 */
describe('Footer', () => {
  it('рендерится с фикстурой из feed', () => {
    const { container } = renderWidget(<Footer {...feedFooter()} />)

    expect(container.firstElementChild).not.toBeNull()
  })

  it('decor кладётся в отдельный слой, скрытый от скринридера', () => {
    renderWidget(<Footer {...feedFooter()} decor={<i data-testid="decor" />} />)

    const layer = screen.getByTestId('decor').parentElement as HTMLElement
    expect(layer).toHaveClass(styles.decor)
    expect(layer).toHaveAttribute('aria-hidden', 'true')
  })

  it('без decor слоя нет', () => {
    const { container } = renderWidget(<Footer {...feedFooter()} />)

    expect(container.querySelector(`.${styles.decor}`)).toBeNull()
  })

  it('служебная строка может нести ссылку', () => {
    // «Доставка - по Бишкеку, …» ведёт на `/delivery`: строкой ссылку не передать.
    renderWidget(
      <Footer
        {...feedFooter()}
        note={
          <>
            Оплата - переводом на карту. <AppLink href="/delivery">Доставка - по Бишкеку</AppLink>
          </>
        }
      />
    )

    expect(screen.getByRole('link', { name: 'Доставка - по Бишкеку' })).toHaveAttribute(
      'href',
      '/delivery'
    )
  })
})
