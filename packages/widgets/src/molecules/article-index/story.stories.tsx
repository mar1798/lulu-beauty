import type { StoryFn, Meta } from '@storybook/react'
import { ArticleIndex } from '.'
import { feedArticleIndex } from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Molecules/ArticleIndex',
  component: ArticleIndex,
} satisfies Meta<typeof ArticleIndex>

const Template: StoryFn<typeof ArticleIndex> = args => (
  <StoryWrapper>
    <ArticleIndex {...args} />
  </StoryWrapper>
)

export const Default = Template.bind({})
Default.parameters = {
  layout: 'centered',
}
Default.args = feedArticleIndex()
