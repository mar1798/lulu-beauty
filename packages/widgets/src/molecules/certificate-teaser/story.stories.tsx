import type { StoryFn, Meta } from '@storybook/react'
import { CertificateTeaser } from '.'
import { feedCertificateTeaser } from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Molecules/CertificateTeaser',
  component: CertificateTeaser,
} satisfies Meta<typeof CertificateTeaser>

const Template: StoryFn<typeof CertificateTeaser> = args => (
  <StoryWrapper>
    <CertificateTeaser {...args} />
  </StoryWrapper>
)

export const Default = Template.bind({})
Default.parameters = {
  layout: 'padded',
}
Default.args = feedCertificateTeaser()
