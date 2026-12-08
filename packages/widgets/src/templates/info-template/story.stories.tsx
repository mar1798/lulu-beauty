import type { StoryFn, Meta } from '@storybook/react'
import { InfoTemplate } from '.'
import { Breadcrumbs } from '../../molecules/breadcrumbs'
import { AppLink } from '../../atoms/app-link'
import { Text } from '../../atoms/text'
import { feedInfoTemplate } from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Templates/InfoTemplate',
  component: InfoTemplate,
} satisfies Meta<typeof InfoTemplate>

const Template: StoryFn<typeof InfoTemplate> = args => (
  <StoryWrapper>
    <InfoTemplate {...args} />
  </StoryWrapper>
)

export const Default = Template.bind({})
Default.parameters = {
  layout: 'padded',
}
Default.args = feedInfoTemplate()

/** Как на сайте: крошки сверху, абзац со ссылкой и приписка внизу. */
export const WithLinks = Template.bind({})
WithLinks.parameters = {
  layout: 'padded',
}
WithLinks.args = {
  ...feedInfoTemplate(),
  breadcrumbs: (
    <Breadcrumbs items={[{ label: 'Главная', link: { href: '/' } }]} current="Доставка и оплата" />
  ),
  sections: [
    ...feedInfoTemplate().sections,
    {
      id: 'contacts',
      title: 'Вопросы',
      body: [
        <Text key="bot" tone="secondary">
          Напишите боту в <AppLink href="https://t.me/example_bot">Telegram</AppLink>.
        </Text>,
      ],
    },
  ],
  footer: (
    <Text size="sm" tone="secondary">
      Остались вопросы - напишите в Instagram.
    </Text>
  ),
}

/** Без сводки - как у «Контактов», где сводить нечего. */
export const WithoutFacts = Template.bind({})
WithoutFacts.parameters = {
  layout: 'padded',
}
WithoutFacts.args = { ...feedInfoTemplate(), facts: undefined }
