import type { StoryFn, Meta } from '@storybook/react'
import { PurchaseFacts } from '.'
import { feedPurchaseFacts } from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Molecules/PurchaseFacts',
  component: PurchaseFacts,
} satisfies Meta<typeof PurchaseFacts>

const Template: StoryFn<typeof PurchaseFacts> = args => (
  <StoryWrapper>
    <PurchaseFacts {...args} />
  </StoryWrapper>
)

/** Четыре строки фактов магазина, как под кнопками на карточке товара. */
export const Default = Template.bind({})
Default.parameters = { layout: 'padded' }
Default.args = feedPurchaseFacts()

/** Телефон 360px: подпись и значение остаются в две колонки, значения переносятся. */
export const Mobile = Template.bind({})
Mobile.parameters = { layout: 'fullscreen', viewport: { defaultViewport: 'mobile1' } }
Mobile.args = feedPurchaseFacts()
