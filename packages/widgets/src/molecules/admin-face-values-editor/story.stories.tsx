import type { StoryFn, Meta } from '@storybook/react'
import { useState } from 'react'
import { AdminFaceValuesEditor } from '.'
import { feedAdminFaceValuesEditor } from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Molecules/AdminFaceValuesEditor',
  component: AdminFaceValuesEditor,
} satisfies Meta<typeof AdminFaceValuesEditor>

/** Строки живут в стори: «добавить» и «убрать» работают по-настоящему. */
const Stateful: StoryFn<typeof AdminFaceValuesEditor> = args => {
  const [rows, setRows] = useState(args.rows)

  return (
    <StoryWrapper>
      <div style={{ maxWidth: 520 }}>
        <AdminFaceValuesEditor {...args} rows={rows} onChange={setRows} />
      </div>
    </StoryWrapper>
  )
}

export const Default = Stateful.bind({})
Default.parameters = { layout: 'padded' }
Default.args = feedAdminFaceValuesEditor()

export const WithErrors = Stateful.bind({})
WithErrors.parameters = { layout: 'padded' }
WithErrors.args = {
  ...feedAdminFaceValuesEditor(),
  rowErrors: [null, null, 'Такой номинал уже есть - оставьте одну строку'],
}
