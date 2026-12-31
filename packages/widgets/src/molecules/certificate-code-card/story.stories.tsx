import type { StoryFn, Meta } from '@storybook/react'
import { CertificateCodeCard } from '.'
import { feedCertificateCodeCard, feedMyCertificate } from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Molecules/CertificateCodeCard',
  component: CertificateCodeCard,
} satisfies Meta<typeof CertificateCodeCard>

const Template: StoryFn<typeof CertificateCodeCard> = args => (
  <StoryWrapper>
    <CertificateCodeCard {...args} />
  </StoryWrapper>
)

export const Default = Template.bind({})
Default.parameters = { layout: 'padded' }
Default.args = feedCertificateCodeCard()

export const PartlySpent = Template.bind({})
PartlySpent.parameters = Default.parameters
PartlySpent.args = {
  ...feedCertificateCodeCard(),
  certificate: feedMyCertificate({
    balanceCents: 300_000,
    uses: [
      {
        orderId: 'order-7',
        isOwnOrder: true,
        amountCents: 100_000,
        status: 'USED',
        createdAt: '2026-12-01T10:00:00Z',
      },
      {
        orderId: 'order-8',
        isOwnOrder: true,
        amountCents: 100_000,
        status: 'RESERVED',
        createdAt: '2026-12-02T10:00:00Z',
      },
      {
        orderId: 'order-9',
        isOwnOrder: true,
        amountCents: 50_000,
        status: 'RELEASED',
        createdAt: '2026-12-03T10:00:00Z',
      },
    ],
  }),
}

export const Spent = Template.bind({})
Spent.parameters = Default.parameters
Spent.args = {
  ...feedCertificateCodeCard(),
  certificate: feedMyCertificate({ state: 'SPENT', balanceCents: 0 }),
}

export const Expired = Template.bind({})
Expired.parameters = Default.parameters
Expired.args = {
  ...feedCertificateCodeCard(),
  certificate: feedMyCertificate({ state: 'EXPIRED' }),
}

export const Revoked = Template.bind({})
Revoked.parameters = Default.parameters
Revoked.args = {
  ...feedCertificateCodeCard(),
  certificate: feedMyCertificate({ status: 'REVOKED', state: 'REVOKED' }),
}

export const Gift = Template.bind({})
Gift.parameters = Default.parameters
Gift.args = {
  ...feedCertificateCodeCard(),
  certificate: feedMyCertificate({
    isGift: true,
    sourceOrderId: null,
    giftMessage: 'С днём рождения!',
  }),
}

/** Телефон 360px: код переносится, кнопка копирования от 44px. */
export const Mobile = Template.bind({})
Mobile.parameters = { layout: 'fullscreen', viewport: { defaultViewport: 'mobile1' } }
Mobile.args = Default.args
