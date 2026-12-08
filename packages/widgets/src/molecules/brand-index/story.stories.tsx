import type { StoryFn, Meta } from '@storybook/react'
import { BrandIndex } from '.'
import { feedBrandIndex } from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Molecules/BrandIndex',
  component: BrandIndex,
} satisfies Meta<typeof BrandIndex>

const Template: StoryFn<typeof BrandIndex> = args => (
  <StoryWrapper>
    <BrandIndex {...args} />
  </StoryWrapper>
)

export const Default = Template.bind({})
Default.parameters = {
  layout: 'centered',
}
Default.args = feedBrandIndex()
