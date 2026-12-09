import type { StoryFn, Meta } from '@storybook/react'
import { ArticleBody } from '.'
import { feedArticleBody } from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Molecules/ArticleBody',
  component: ArticleBody,
} satisfies Meta<typeof ArticleBody>

const Template: StoryFn<typeof ArticleBody> = args => (
  <StoryWrapper>
    <ArticleBody {...args} />
  </StoryWrapper>
)

export const Default = Template.bind({})
Default.parameters = {
  layout: 'centered',
}
Default.args = feedArticleBody()
