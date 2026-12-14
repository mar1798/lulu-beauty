import type { StoryFn, Meta } from '@storybook/react'
import { CertificateGuide } from '.'
import { feedCertificateGuide } from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Molecules/CertificateGuide',
  component: CertificateGuide,
} satisfies Meta<typeof CertificateGuide>

const Template: StoryFn<typeof CertificateGuide> = args => (
  <StoryWrapper>
    <CertificateGuide {...args} />
  </StoryWrapper>
)

export const Default = Template.bind({})
Default.parameters = {
  layout: 'padded',
}
Default.args = feedCertificateGuide()
