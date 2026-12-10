import type { StoryFn, Meta } from '@storybook/react'
import { AdminBrandsPanel } from '.'
import { feedAdminBrandsPanel } from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Organisms/AdminBrandsPanel',
  component: AdminBrandsPanel,
} satisfies Meta<typeof AdminBrandsPanel>

const Template: StoryFn<typeof AdminBrandsPanel> = args => (
  <StoryWrapper>
    <AdminBrandsPanel {...args} />
  </StoryWrapper>
)

export const Default = Template.bind({})
Default.parameters = {
  layout: 'fullscreen',
}
Default.args = feedAdminBrandsPanel()
