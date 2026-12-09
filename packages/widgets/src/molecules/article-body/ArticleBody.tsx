import clsx from 'clsx'
import { type FC, type ReactNode } from 'react'
import type { IArticleBlock, IArticleBodyProps, IBasicStyling } from '../../types'
import { Heading } from '../../atoms/heading'
import { Text } from '../../atoms/text'
import { parseArticleBody } from '../../utils/articleBody'
import * as styles from './ArticleBody.css'

/**
 * Текст статьи раздела `/guides`: абзацы, подзаголовки `h2` и списки.
 *
 * Строку владельца разбирает чистая `parseArticleBody` (`utils/articleBody.ts`),
 * а здесь блоки становятся React-элементами. `dangerouslySetInnerHTML` нет и
 * не будет: текст выводится как текст, так что HTML, набранный в админке,
 * виден буквами и ничего не исполняет. Колонка узкая (680px, как у справки):
 * статью читают строками.
 */

const renderBlock = (block: IArticleBlock, index: number): ReactNode => {
  // Блоки статичны и могут повторяться - ключ по позиции.
  if (block.kind === 'heading') {
    return (
      <Heading key={index} level={2} size="md" className={styles.heading}>
        {block.text}
      </Heading>
    )
  }

  if (block.kind === 'list') {
    return (
      <ul key={index} className={styles.list}>
        {block.items.map((item, itemIndex) => (
          <li key={itemIndex} className={styles.listItem}>
            <Text as="span">{item}</Text>
          </li>
        ))}
      </ul>
    )
  }

  return <Text key={index}>{block.text}</Text>
}

export const ArticleBody: FC<IArticleBodyProps & IBasicStyling> = ({ body, className }) => (
  <div className={clsx(styles.container, className)}>{parseArticleBody(body).map(renderBlock)}</div>
)
