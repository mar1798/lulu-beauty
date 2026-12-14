import type { StoryFn, Meta } from '@storybook/react'
import { useState } from 'react'
import { CertificateDetails } from '.'
import { feedCertificateDetails, feedProductImageDto } from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Organisms/CertificateDetails',
  component: CertificateDetails,
} satisfies Meta<typeof CertificateDetails>

/** Выбор живёт в стори, как на странице дизайна. */
const Stateful: StoryFn<typeof CertificateDetails> = args => {
  const [selectedId, setSelectedId] = useState<string | null>(args.selectedId)

  return (
    <StoryWrapper>
      <CertificateDetails
        {...args}
        selectedId={selectedId}
        onSelect={setSelectedId}
        action={<button type="button">В корзину</button>}
        note={<p>Код придёт в Telegram-боте после оплаты.</p>}
      />
    </StoryWrapper>
  )
}

export const Default = Stateful.bind({})
Default.args = feedCertificateDetails()

export const WithPhoto = Stateful.bind({})
WithPhoto.args = (() => {
  const props = feedCertificateDetails()

  return {
    ...props,
    certificate: { ...props.certificate, images: [feedProductImageDto(true, 0)] },
  }
})()
