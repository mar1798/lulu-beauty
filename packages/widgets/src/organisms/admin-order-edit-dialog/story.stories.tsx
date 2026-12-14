import type { StoryFn, Meta } from '@storybook/react'
import { AdminOrderEditDialog } from '.'
import { feedAdminOrder, feedAdminOrderEditDialog } from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Organisms/AdminOrderEditDialog',
  component: AdminOrderEditDialog,
} satisfies Meta<typeof AdminOrderEditDialog>

const Template: StoryFn<typeof AdminOrderEditDialog> = args => (
  <StoryWrapper>
    <AdminOrderEditDialog {...args} />
  </StoryWrapper>
)

export const Default = Template.bind({})
Default.parameters = {
  layout: 'centered',
}
Default.args = feedAdminOrderEditDialog()

/** Оплаченная заявка: строка сертификата заморожена, обычная правится. */
export const FrozenCertificate = Template.bind({})
FrozenCertificate.parameters = {
  layout: 'centered',
}
FrozenCertificate.args = (() => {
  const props = feedAdminOrderEditDialog()
  const [first, ...rest] = props.lines

  return {
    ...props,
    order: feedAdminOrder({ status: 'CONFIRMED', customerName: 'Айгуль' }),
    lines: [
      {
        ...(first as NonNullable<typeof first>),
        productName: 'Подарочный сертификат',
        productBrand: null,
        productVolumeMl: null,
        productFaceValueCents: 300_000,
        isFrozen: true,
      },
      ...rest,
    ],
  }
})()
