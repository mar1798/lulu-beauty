import clsx from 'clsx'
import { type FC } from 'react'
import type { IBasicStyling, ICertificateGuideProps } from '../../types'
import { Heading } from '../../atoms/heading'
import { Text } from '../../atoms/text'
import * as styles from './CertificateGuide.css'

/**
 * Пояснение под дизайнами на странице «Сертификаты»: как купить, как
 * воспользоваться, что важно знать, и подпись магазина в конце.
 *
 * Шаги - настоящий `<ol>`: порядок несёт смысл, и скринридер объявит «пункт 1
 * из 4». Номер в кружке нарисован отдельно и скрыт от него, иначе прозвучал бы
 * дважды. Пункты без порядка - `<ul>` с марочной точкой. Весь текст приходит
 * пропсами: копирайт живёт на стороне сайта.
 */
export const CertificateGuide: FC<ICertificateGuideProps & IBasicStyling> = ({
  sections,
  closing,
  id,
  className,
}) => (
  <div id={id} className={clsx(styles.container, className)}>
    <div className={styles.sections}>
      {sections.map(section => (
        <section key={section.title} className={styles.section}>
          <Heading level={2} size="sm">
            {section.title}
          </Heading>

          {section.note !== undefined && <Text tone="secondary">{section.note}</Text>}

          {section.steps !== undefined && section.steps.length > 0 && (
            <ol className={styles.steps}>
              {section.steps.map((step, index) => (
                // Список статичен, а строки могут повторяться - ключ по позиции
                <li key={index} className={styles.step}>
                  <span className={styles.number} aria-hidden={true}>
                    {index + 1}
                  </span>
                  <Text as="span" tone="secondary">
                    {step}
                  </Text>
                </li>
              ))}
            </ol>
          )}

          {section.points !== undefined && section.points.length > 0 && (
            <ul className={styles.points}>
              {section.points.map((point, index) => (
                <li key={index} className={styles.point}>
                  <Text as="span" tone="secondary">
                    {point}
                  </Text>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>

    {closing !== undefined && closing.length > 0 && (
      <div className={styles.closing}>
        {closing.map(line => (
          <Text key={line}>{line}</Text>
        ))}
      </div>
    )}
  </div>
)
