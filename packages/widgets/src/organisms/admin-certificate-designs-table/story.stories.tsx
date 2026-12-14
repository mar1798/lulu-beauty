import type { StoryFn, Meta } from '@storybook/react'
import { AdminCertificateDesignsTable } from '.'
import { feedAdminCertificateDesignsTable } from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Organisms/AdminCertificateDesignsTable',
  component: AdminCertificateDesignsTable,
} satisfies Meta<typeof AdminCertificateDesignsTable>

const Template: StoryFn<typeof AdminCertificateDesignsTable> = args => (
  <StoryWrapper>
    <AdminCertificateDesignsTable {...args} />
  </StoryWrapper>
)

export const Default = Template.bind({})
Default.parameters = { layout: 'padded' }
Default.args = feedAdminCertificateDesignsTable()

/** Телефон 375px: строки таблицы раскладываются в карточки. */
export const Mobile = Template.bind({})
Mobile.parameters = { layout: 'fullscreen', viewport: { defaultViewport: 'mobile' } }
Mobile.args = Default.args

export const Loading = Template.bind({})
Loading.parameters = { layout: 'fullscreen' }
Loading.args = { ...feedAdminCertificateDesignsTable(), isLoading: true }
