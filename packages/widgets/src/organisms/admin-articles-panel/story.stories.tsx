import type { StoryFn, Meta } from '@storybook/react'
import { AdminArticlesPanel } from '.'
import { feedAdminArticlesPanel } from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Organisms/AdminArticlesPanel',
  component: AdminArticlesPanel,
} satisfies Meta<typeof AdminArticlesPanel>

const Template: StoryFn<typeof AdminArticlesPanel> = args => (
  <StoryWrapper>
    <AdminArticlesPanel {...args} />
  </StoryWrapper>
)

export const Default = Template.bind({})
Default.parameters = {
  layout: 'centered',
}
Default.args = feedAdminArticlesPanel()
