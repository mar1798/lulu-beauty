import clsx from 'clsx'
import { type FC } from 'react'
import type { IBasicStyling, IInfoBlock, IInfoTemplateProps } from '../../types'
import { Container } from '../../atoms/container'
import { Heading } from '../../atoms/heading'
import { Text } from '../../atoms/text'
import * as styles from './InfoTemplate.css'

/**
 * Справочная страница магазина: «Доставка и оплата», «О магазине», «Контакты».
 *
 * Родственник `LegalTemplate`, но не он: правовой документ нумерует пункты,
 * держит дату редакции и запрещает разметку в тексте, а справке нужны ссылки
 * посреди абзаца (на бота, на соседнюю страницу), крошки и сводка «коротко»
 * сверху. Сводка - отдельный `<dl>` над разделами: человек из Алматы должен
 * увидеть, что Казахстан обслуживается, не дочитывая до третьего раздела.
 *
 * Весь текст приходит пропсами и рендерится на сервере - страница статическая,
 * и поисковику (и ИИ-ответу) достаётся готовый HTML.
 */
export const InfoTemplate: FC<IInfoTemplateProps & IBasicStyling> = ({
  breadcrumbs,
  title,
  lead,
  facts,
  sections,
  footer,
  className,
}) => (
  <Container as="article" className={clsx(styles.container, className)}>
    {breadcrumbs}

    <header className={styles.head}>
      <Heading level={1}>{title}</Heading>
      {lead !== undefined && <Text tone="secondary">{lead}</Text>}
    </header>

    {facts !== undefined && facts.length > 0 && (
      <dl className={styles.facts}>
        {facts.map(fact => (
          <div key={fact.label} className={styles.fact}>
            <dt className={styles.factLabel}>{fact.label}</dt>
            <dd className={styles.factValue}>{fact.value}</dd>
          </div>
        ))}
      </dl>
    )}

    <div className={styles.sections}>
      {sections.map(section => (
        <section key={section.id} className={styles.section} aria-labelledby={section.id}>
          <Heading level={2} size="sm" id={section.id} className={styles.anchor}>
            {section.title}
          </Heading>

          {section.body.map((block, index) => (
            <InfoBlock key={index} block={block} />
          ))}
        </section>
      ))}
    </div>

    {footer !== undefined && <footer className={styles.footer}>{footer}</footer>}
  </Container>
)

/** Строка - абзац, массив - список с маркерами, элемент - как передали. */
const InfoBlock: FC<{ block: IInfoBlock }> = ({ block }) => {
  if (typeof block === 'string') {
    return <Text tone="secondary">{block}</Text>
  }

  if (Array.isArray(block)) {
    return (
      <ul className={styles.list}>
        {block.map((line, index) => (
          // Список статичен, а строки могут повторяться - ключ по позиции
          <li key={index} className={styles.listItem}>
            <Text as="span" tone="secondary">
              {line}
            </Text>
          </li>
        ))}
      </ul>
    )
  }

  return block
}
