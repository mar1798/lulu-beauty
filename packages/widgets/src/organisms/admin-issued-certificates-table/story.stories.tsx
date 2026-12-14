import type { StoryFn, Meta } from '@storybook/react'
import { AdminIssuedCertificatesTable } from '.'
import { feedAdminIssuedCertificatesTable } from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Organisms/AdminIssuedCertificatesTable',
  component: AdminIssuedCertificatesTable,
} satisfies Meta<typeof AdminIssuedCertificatesTable>

const Template: StoryFn<typeof AdminIssuedCertificatesTable> = args => (
  <StoryWrapper>
    <AdminIssuedCertificatesTable {...args} />
  </StoryWrapper>
)

export const Default = Template.bind({})
Default.parameters = { layout: 'padded' }
Default.args = feedAdminIssuedCertificatesTable()

/** Телефон 375px: строки таблицы раскладываются в карточки. */
export const Mobile = Template.bind({})
Mobile.parameters = { layout: 'fullscreen', viewport: { defaultViewport: 'mobile' } }
Mobile.args = Default.args

export const Loading = Template.bind({})
Loading.parameters = { layout: 'fullscreen' }
Loading.args = { ...feedAdminIssuedCertificatesTable(), isLoading: true }
