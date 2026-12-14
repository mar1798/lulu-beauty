import type { StoryFn, Meta } from '@storybook/react'
import { AdminCertificateExtendDialog } from '.'
import { feedAdminCertificateExtendDialog } from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Organisms/AdminCertificateExtendDialog',
  component: AdminCertificateExtendDialog,
} satisfies Meta<typeof AdminCertificateExtendDialog>

const Template: StoryFn<typeof AdminCertificateExtendDialog> = args => (
  <StoryWrapper>
    <AdminCertificateExtendDialog {...args} />
  </StoryWrapper>
)

export const Default = Template.bind({})
Default.parameters = { layout: 'centered' }
Default.args = feedAdminCertificateExtendDialog()

export const PastDate = Template.bind({})
PastDate.parameters = { layout: 'centered' }
PastDate.args = { ...feedAdminCertificateExtendDialog(), value: '2026-12-01' }
