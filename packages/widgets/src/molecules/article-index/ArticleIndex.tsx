import clsx from 'clsx'
import { type FC } from 'react'
import type { IArticleIndexProps, IBasicStyling } from '../../types'
import { IconChevronRight } from '../../svg/icons'
import { AppLink } from '../../atoms/app-link'
import { formatDate } from '../../utils/datetime'
import * as styles from './ArticleIndex.css'

/**
 * Оглавление статей (`/guides`): заголовок, дата публикации и вводка каждой
 * статьи, всё - одна ссылка на её страницу.
 *
 * Родственник `BrandIndex`, но в одну колонку: у статьи строка длиннее, и
 * вводку читают. Дата - `<time>` с машинным значением: поисковик сверяет её
 * с `datePublished` разметки статьи. Порядок задаёт страница (новые первыми).
 */
export const ArticleIndex: FC<IArticleIndexProps & IBasicStyling> = ({
  articles,
  buildHref,
  className,
}) => (
  <ul className={clsx(styles.container, className)}>
    {articles.map(article => (
      <li key={article.slug}>
        <AppLink href={buildHref(article)} className={styles.item}>
          <span className={styles.text}>
            <span className={styles.title}>{article.title}</span>
            <time className={styles.date} dateTime={article.publishedAt}>
              {formatDate(article.publishedAt)}
            </time>
            {article.lead !== '' && <span className={styles.lead}>{article.lead}</span>}
          </span>

          <IconChevronRight className={styles.chevron} />
        </AppLink>
      </li>
    ))}
  </ul>
)
