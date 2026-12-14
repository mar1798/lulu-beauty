import { describe, expect, it } from 'vitest'
import { CertificateGuide } from '.'
import { feedCertificateGuide } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

describe('CertificateGuide', () => {
  it('рендерится с фикстурой из feed', () => {
    const { container } = renderWidget(<CertificateGuide {...feedCertificateGuide()} />)

    expect(container.firstElementChild).not.toBeNull()
  })

  it('шаги - нумерованный список, пункты - маркированный, номера скрыты от скринридера', () => {
    const { container } = renderWidget(
      <CertificateGuide
        sections={[
          { title: 'Шаги', steps: ['Первый', 'Второй'] },
          { title: 'Пункты', points: ['Один', 'Два', 'Три'] },
        ]}
      />
    )

    expect(container.querySelectorAll('ol > li')).toHaveLength(2)
    expect(container.querySelectorAll('ul > li')).toHaveLength(3)
    expect(container.querySelector('ol [aria-hidden="true"]')?.textContent).toBe('1')
  })

  it('подпись в конце - только когда передана', () => {
    const { container, rerender } = renderWidget(
      <CertificateGuide sections={[{ title: 'Раздел', note: 'Текст' }]} closing={['С заботой']} />
    )
    expect(container.textContent).toContain('С заботой')

    rerender(<CertificateGuide sections={[{ title: 'Раздел', note: 'Текст' }]} />)
    expect(container.textContent).not.toContain('С заботой')
  })
})
