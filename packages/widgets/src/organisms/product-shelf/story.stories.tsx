import type { StoryFn, Meta } from '@storybook/react'
import { ProductShelf } from '.'
import { feedProductShelf } from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Organisms/ProductShelf',
  component: ProductShelf,
} satisfies Meta<typeof ProductShelf>

const Template: StoryFn<typeof ProductShelf> = args => (
  <StoryWrapper>
    <ProductShelf {...args} />
  </StoryWrapper>
)

/** «Другие товары {Бренд}» со ссылкой на страницу бренда. */
export const Default = Template.bind({})
Default.parameters = {
  layout: 'padded',
}
Default.args = feedProductShelf()

/** «Похожие товары» - полка со ссылкой на категорию. */
export const Similar = Template.bind({})
Similar.parameters = {
  layout: 'padded',
}
Similar.args = {
  ...feedProductShelf(),
  title: 'Похожие товары',
  link: { label: 'Все товары категории «Тонер»', href: '/catalog/category/toner' },
}
