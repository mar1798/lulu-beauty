import type { StoryFn, Meta } from '@storybook/react'
import { useState } from 'react'
import { CertificateCard } from '.'
import { feedCertificateCard, feedProductImageDto } from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Molecules/CertificateCard',
  component: CertificateCard,
} satisfies Meta<typeof CertificateCard>

/** Выбор живёт в стори, как на странице «Сертификаты». */
const Stateful: StoryFn<typeof CertificateCard> = args => {
  const [selectedId, setSelectedId] = useState<string | null>(args.selectedId)

  return (
    <StoryWrapper>
      <div style={{ width: 360 }}>
        <CertificateCard
          {...args}
          selectedId={selectedId}
          onSelect={setSelectedId}
          action={<button type="button">В корзину</button>}
        />
      </div>
    </StoryWrapper>
  )
}

/** Без фото - заглушка, как у карточки товара. */
export const Default = Stateful.bind({})
Default.parameters = { layout: 'centered' }
Default.args = feedCertificateCard()

export const WithPhoto = Stateful.bind({})
WithPhoto.parameters = { layout: 'centered' }
WithPhoto.args = (() => {
  const props = feedCertificateCard()

  return {
    ...props,
    certificate: { ...props.certificate, images: [feedProductImageDto(true, 0)] },
  }
})()
