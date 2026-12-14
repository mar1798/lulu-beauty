import type { StoryFn, Meta } from '@storybook/react'
import { AdminOrdersTable } from '.'
import { feedAdminOrder, feedAdminOrdersTable } from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Organisms/AdminOrdersTable',
  component: AdminOrdersTable,
} satisfies Meta<typeof AdminOrdersTable>

const Template: StoryFn<typeof AdminOrdersTable> = args => (
  <StoryWrapper>
    <AdminOrdersTable {...args} />
  </StoryWrapper>
)

export const Default = Template.bind({})
Default.parameters = {
  layout: 'fullscreen',
}
Default.args = feedAdminOrdersTable()

/** В заявке подарочный сертификат: код, сумма и «К переводу»; «Скидка» недоступна. */
export const WithCertificate = Template.bind({})
WithCertificate.parameters = {
  layout: 'fullscreen',
}
WithCertificate.args = {
  ...feedAdminOrdersTable(),
  orders: [
    feedAdminOrder({
      status: 'AWAITING_PAYMENT',
      subtotalCents: 300_000,
      totalCents: 300_000,
      certificate: { code: 'GC-7K2M-9QXA', amountCents: 100_000 },
    }),
  ],
}
