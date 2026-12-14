import type { StoryFn, Meta } from '@storybook/react'
import { AdminTabs } from '.'
import { feedAdminTabs } from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Molecules/AdminTabs',
  component: AdminTabs,
} satisfies Meta<typeof AdminTabs>

const Template: StoryFn<typeof AdminTabs> = args => (
  <StoryWrapper>
    <AdminTabs {...args} />
  </StoryWrapper>
)

export const Default = Template.bind({})
Default.parameters = {
  layout: 'padded',
}
Default.args = feedAdminTabs()
