import type { StoryFn, Meta } from '@storybook/react'
import { AdminCertificateGrantDialog } from '.'
import {
  feedAdminCertificateGrantDialog,
  feedCustomerOption,
  feedCustomerSelect,
} from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Organisms/AdminCertificateGrantDialog',
  component: AdminCertificateGrantDialog,
} satisfies Meta<typeof AdminCertificateGrantDialog>

const Template: StoryFn<typeof AdminCertificateGrantDialog> = args => (
  <StoryWrapper>
    <AdminCertificateGrantDialog {...args} />
  </StoryWrapper>
)

export const Default = Template.bind({})
Default.parameters = { layout: 'centered' }
Default.args = feedAdminCertificateGrantDialog()

export const NotInBot = Template.bind({})
NotInBot.parameters = Default.parameters
NotInBot.args = {
  ...feedAdminCertificateGrantDialog(),
  customerSelect: {
    ...feedCustomerSelect(),
    value: feedCustomerOption({ name: 'Айгерим', telegramLinked: false }),
  },
}

export const Failed = Template.bind({})
Failed.parameters = Default.parameters
Failed.args = { ...feedAdminCertificateGrantDialog(), error: 'Номинал больше не продаётся' }

/** Телефон 360px: поля в одну колонку. */
export const Mobile = Template.bind({})
Mobile.parameters = { layout: 'fullscreen', viewport: { defaultViewport: 'mobile1' } }
Mobile.args = Default.args
