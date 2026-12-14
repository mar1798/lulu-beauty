import type { StoryFn, Meta } from '@storybook/react'
import { useState } from 'react'
import { FaceValuePicker } from '.'
import { feedFaceValuePicker } from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Molecules/FaceValuePicker',
  component: FaceValuePicker,
} satisfies Meta<typeof FaceValuePicker>

/** Выбор живёт в стори, как на страницах сертификатов. */
const Stateful: StoryFn<typeof FaceValuePicker> = args => {
  const [selectedId, setSelectedId] = useState<string | null>(args.selectedId)

  return (
    <StoryWrapper>
      <FaceValuePicker {...args} selectedId={selectedId} onSelect={setSelectedId} />
    </StoryWrapper>
  )
}

export const Default = Stateful.bind({})
Default.parameters = { layout: 'centered' }
Default.args = feedFaceValuePicker()
