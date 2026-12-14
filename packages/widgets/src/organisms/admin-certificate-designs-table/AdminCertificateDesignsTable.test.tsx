import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { AdminCertificateDesignsTable, describeFaceValues } from '.'
import { feedAdminCertificateDesignsTable, feedCertificateDesign } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

describe('AdminCertificateDesignsTable', () => {
  it('рендерится с фикстурой из feed', () => {
    const { container } = renderWidget(
      <AdminCertificateDesignsTable {...feedAdminCertificateDesignsTable()} />
    )

    expect(container.firstElementChild).not.toBeNull()
  })

  it('номиналы - по возрастанию, валюта один раз', () => {
    expect(describeFaceValues(feedCertificateDesign())).toMatch(/^3.000 \/ 5.000 \/ 10.000 сом$/)
  })

  it('архивный дизайн помечен и ссылается на просмотр и предлагает «Восстановить», живой - «В архив»', async () => {
    const onArchive = vi.fn()
    const onRestore = vi.fn()
    const props = feedAdminCertificateDesignsTable()

    renderWidget(
      <AdminCertificateDesignsTable {...props} onArchive={onArchive} onRestore={onRestore} />
    )

    const [, , outOfStock, archived] = screen.getAllByRole('row')

    expect(within(archived).getByText('В архиве')).toBeInTheDocument()
    expect(within(outOfStock).getByText('Нет в наличии')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Действия «Сертификат «Зима»»' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Восстановить' }))

    expect(screen.getByRole('link', { name: 'Сертификат «Зима»' })).toHaveAttribute(
      'href',
      `/admin/certificates/designs/${props.designs[2].id}`
    )
    expect(onRestore).toHaveBeenCalledWith(props.designs[2])
    expect(onArchive).not.toHaveBeenCalled()
  })

  it('пустой список показывает emptyState', () => {
    renderWidget(
      <AdminCertificateDesignsTable
        {...feedAdminCertificateDesignsTable()}
        designs={[]}
        emptyState={<p>Дизайнов нет</p>}
      />
    )

    expect(screen.getByText('Дизайнов нет')).toBeInTheDocument()
  })
})
