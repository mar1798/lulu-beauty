import type { StoryFn, Meta } from '@storybook/react'
import { AdminCertificateDesignForm } from '.'
import {
  feedAdminCertificateDesignForm,
  feedCertificateDesign,
  feedProductImageDto,
} from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Organisms/AdminCertificateDesignForm',
  component: AdminCertificateDesignForm,
} satisfies Meta<typeof AdminCertificateDesignForm>

const Template: StoryFn<typeof AdminCertificateDesignForm> = args => (
  <StoryWrapper>
    <AdminCertificateDesignForm {...args} />
  </StoryWrapper>
)

/** Новый дизайн: одна пустая строка номинала, фото копятся в форме. */
export const Create = Template.bind({})
Create.parameters = { layout: 'fullscreen' }
Create.args = feedAdminCertificateDesignForm()

/** Сохранённый дизайн: суммы номиналов не правятся, галерея работает сразу. */
export const Edit = Template.bind({})
Edit.parameters = { layout: 'fullscreen' }
Edit.args = {
  ...feedAdminCertificateDesignForm(),
  design: feedCertificateDesign(),
  images: [feedProductImageDto(true, 0)],
  onImagesUpload: () => undefined,
  onImageDelete: () => undefined,
  onImagesArrange: () => undefined,
}
