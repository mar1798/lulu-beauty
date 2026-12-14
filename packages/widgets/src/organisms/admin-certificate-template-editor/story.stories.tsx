import type { StoryFn, Meta } from '@storybook/react'
import { AdminCertificateTemplateEditor } from '.'
import { feedCertificateTemplate } from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Organisms/AdminCertificateTemplateEditor',
  component: AdminCertificateTemplateEditor,
} satisfies Meta<typeof AdminCertificateTemplateEditor>

const noop = (): void => undefined

const Template: StoryFn<typeof AdminCertificateTemplateEditor> = args => (
  <StoryWrapper>
    <AdminCertificateTemplateEditor {...args} />
  </StoryWrapper>
)

export const Default = Template.bind({})
Default.parameters = { layout: 'padded' }
Default.args = {
  template: feedCertificateTemplate(),
  onUploadImage: noop,
  onSaveBoxes: noop,
  onPreview: noop,
  onDelete: noop,
}

/** Шаблона ещё нет: только загрузка картинки. */
export const Empty = Template.bind({})
Empty.parameters = Default.parameters
Empty.args = { ...Default.args, template: null }

export const ReadOnly = Template.bind({})
ReadOnly.parameters = Default.parameters
ReadOnly.args = { ...Default.args, isReadOnly: true }
