import type { StoryFn, Meta } from '@storybook/react'
import { useState } from 'react'
import { CartActionRow } from '.'
import { feedCartActionRow } from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Molecules/CartActionRow',
  component: CartActionRow,
} satisfies Meta<typeof CartActionRow>

/** Нажатие кладёт «в корзину» - кнопка ужимается, слева выезжает количество; «−» возвращает. */
const Template: StoryFn<typeof CartActionRow> = args => {
  const [isInCart, setIsInCart] = useState(args.isInCart ?? false)

  return (
    <StoryWrapper>
      <div style={{ width: 420 }}>
        <CartActionRow
          {...args}
          isInCart={isInCart}
          quantity={
            <button type="button" onClick={() => setIsInCart(false)}>
              − 1 +
            </button>
          }
          action={
            <button type="button" onClick={() => setIsInCart(true)}>
              {isInCart ? '🛒' : 'В корзину'}
            </button>
          }
        />
      </div>
    </StoryWrapper>
  )
}

export const Default = Template.bind({})
Default.parameters = {
  layout: 'centered',
}
Default.args = feedCartActionRow()
