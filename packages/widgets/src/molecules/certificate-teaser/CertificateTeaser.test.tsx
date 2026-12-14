import { describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import { CertificateTeaser } from '.'
import { feedCertificateTeaser } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

describe('CertificateTeaser', () => {
  it('вся плашка - одна ссылка на сертификаты', () => {
    renderWidget(<CertificateTeaser {...feedCertificateTeaser()} />)

    const links = screen.getAllByRole('link')

    expect(links).toHaveLength(1)
    expect(links[0]).toHaveAttribute('href', '/certificates')
    expect(links[0]).toHaveTextContent('Подарите сертификат')
  })
})
