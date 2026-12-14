import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { FaceValuePicker } from '.'
import { feedFaceValuePicker } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

describe('FaceValuePicker', () => {
  it('называет номиналы суммой и отмечает выбранный', () => {
    renderWidget(<FaceValuePicker {...feedFaceValuePicker()} />)

    const options = screen.getAllByRole('radio')
    expect(options).toHaveLength(3)
    expect(options[0]).toHaveTextContent(/^3.000$/)
    expect(options[0]).toHaveAccessibleName(/3.000 сом/)
    expect(options[0]).toHaveAttribute('aria-checked', 'true')
  })

  it('кончившийся номинал погашен и не выбирается', async () => {
    const onSelect = vi.fn()

    renderWidget(<FaceValuePicker {...feedFaceValuePicker()} onSelect={onSelect} />)

    const soldOut = screen.getAllByRole('radio')[2] as HTMLElement
    expect(soldOut).toBeDisabled()
    await userEvent.click(soldOut)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('стрелка и End ходят по номиналам в наличии', async () => {
    const onSelect = vi.fn()
    const props = feedFaceValuePicker()

    renderWidget(<FaceValuePicker {...props} onSelect={onSelect} />)

    ;(screen.getAllByRole('radio')[0] as HTMLElement).focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(onSelect).toHaveBeenLastCalledWith(props.faceValues[1]?.id)
    await userEvent.keyboard('{End}')
    expect(onSelect).toHaveBeenLastCalledWith(props.faceValues[1]?.id)
  })

  it('без выбора единственная остановка Tab - первый номинал в наличии', () => {
    renderWidget(<FaceValuePicker {...feedFaceValuePicker()} selectedId={null} />)

    const options = screen.getAllByRole('radio')
    expect(options[0]).toHaveAttribute('tabindex', '0')
    expect(options[1]).toHaveAttribute('tabindex', '-1')
  })

  it('группа подписана словом «Сумма»; с labelledBy - и названием перед ним', () => {
    const { rerender } = renderWidget(<FaceValuePicker {...feedFaceValuePicker()} />)

    expect(screen.getByRole('radiogroup')).toHaveAccessibleName('Сумма')

    rerender(
      <>
        <h2 id="design">Весенний</h2>
        <FaceValuePicker {...feedFaceValuePicker()} labelledBy="design" />
      </>
    )

    expect(screen.getByRole('radiogroup')).toHaveAccessibleName('Весенний Сумма')
  })
})
