import React, { useState } from 'react'
import type { GetStaticProps } from 'next'
import useSWR from 'swr'
import type { IPublicCertificate } from 'widgets/types'
import { Text } from 'widgets/atoms'
import { Breadcrumbs, CertificateCard, CertificateGuide, EmptyState } from 'widgets/molecules'
import { CatalogTemplate } from 'widgets/templates'
import { SiteLayout } from '@/layouts/SiteLayout'
import { CertificateAddToCart } from '@/components/CertificateAddToCart'
import { CertificateClosedNote } from '@/components/CertificateClosedNote'
import { JsonLd } from '@/components/JsonLd'
import { PageMeta } from '@/components/PageMeta'
import { listCertificates } from '@/services/endpoints/certificates'
import { getActiveCycleOrNull } from '@/services/endpoints/cycles'
import { activeCycleFallback, isFreshRender, type ISwrFallback } from '@/services/swrFallback'
import { certificatesKey } from '@/services/swrKeys'
import {
  CERTIFICATES_GUIDE,
  CERTIFICATES_GUIDE_ID,
  CERTIFICATES_INTRO,
  CERTIFICATES_TAGLINE,
} from '@/utils/certificatePages'
import { CERTIFICATES_NAME, CERTIFICATES_PATH } from '@/utils/certificatePaths'
import { breadcrumbsLd, certificateListLd } from '@/utils/jsonLd'
import * as styles from '@/styles/layout.css'

/**
 * Подарочные сертификаты: дизайны с номиналами, «В корзину», под ними -
 * пояснение, как купить и как воспользоваться (`CertificateGuide`). Пояснение
 * стоит после сетки, а не над ней: за ним приходят реже, чем за покупкой.
 *
 * Статика с ISR, как витрина: дизайны меняет владелец в админке, минута
 * устаревания приемлема. SWR берёт готовый список из `getStaticProps` как
 * `fallbackData` и перечитывает его, если копия старая или её нет вовсе
 * (`null` - API был недоступен при сборке). Покупается
 * сертификат только отсюда (или со страницы дизайна): через корзину и
 * оформление, в избранное он не сохраняется.
 */

const REVALIDATE_SECONDS = 60

const TITLE = 'Подарочные сертификаты Sululu - купить в Бишкеке'
const DESCRIPTION =
  'Подарочный сертификат Sululu: выберите номинал, оформите заявку, оплатите переводом - код придёт в Telegram-боте, его можно переслать тому, кому дарите.'

const BREADCRUMBS = [
  { name: 'Главная', path: '/' },
  { name: CERTIFICATES_NAME, path: CERTIFICATES_PATH },
]

interface ICertificatesPageProps {
  /** `null` при недоступном API: ISR подхватит позже, сборка не падает, а клиент запросит список сам. */
  certificates: IPublicCertificate[] | null
  fallback: ISwrFallback
}

export const getStaticProps: GetStaticProps<ICertificatesPageProps> = async () => {
  const cycle = await getActiveCycleOrNull().catch(() => null)

  try {
    return {
      props: {
        certificates: await listCertificates(),
        fallback: activeCycleFallback(cycle),
      },
      revalidate: REVALIDATE_SECONDS,
    }
  } catch {
    // API недоступен (сеть, 5xx): `null`, и клиент перечитает список сам.
    return {
      props: { certificates: null, fallback: activeCycleFallback(cycle) },
      revalidate: REVALIDATE_SECONDS,
    }
  }
}

/** Карточка со своим выбором номинала: у каждого дизайна он свой. */
const Design: React.FC<{ certificate: IPublicCertificate; isPriority: boolean }> = ({
  certificate,
  isPriority,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(
    () => certificate.faceValues.find(faceValue => faceValue.inStock)?.id ?? null
  )
  // Выбранный номинал мог кончиться после перечитывания списка: берём первый в наличии.
  const available = certificate.faceValues.filter(faceValue => faceValue.inStock)
  const effectiveId = available.some(faceValue => faceValue.id === selectedId)
    ? selectedId
    : (available[0]?.id ?? null)

  return (
    <CertificateCard
      certificate={certificate}
      href={`/catalog/${encodeURIComponent(certificate.slug)}`}
      selectedId={effectiveId}
      onSelect={setSelectedId}
      isPriority={isPriority}
      action={
        <CertificateAddToCart
          variantId={effectiveId}
          certificateName={certificate.name}
          isCompact={true}
        />
      }
    />
  )
}

const CertificatesPage: React.FC<ICertificatesPageProps> = ({ certificates, fallback }) => {
  const { data } = useSWR(certificatesKey, listCertificates, {
    fallbackData: certificates ?? undefined,
    revalidateOnMount: certificates === null || !isFreshRender(fallback),
  })
  const designs = data ?? []

  return (
    <SiteLayout>
      <PageMeta title={TITLE} description={DESCRIPTION} path={CERTIFICATES_PATH} />

      <JsonLd data={breadcrumbsLd(BREADCRUMBS)} />
      {designs.length > 0 && <JsonLd data={certificateListLd(designs)} />}

      <CatalogTemplate
        title={`${CERTIFICATES_NAME} Sululu`}
        banner={
          <>
            <Breadcrumbs
              items={BREADCRUMBS.slice(0, -1).map(item => ({
                label: item.name,
                link: { href: item.path },
              }))}
              current={CERTIFICATES_NAME}
            />
            <CertificateClosedNote />
          </>
        }
        summary={CERTIFICATES_TAGLINE}
      >
        <Text tone="secondary" className={styles.certificateIntro}>
          {CERTIFICATES_INTRO}{' '}
          {/* Якорь на этой же странице: обычная `<a>`, роутер тут не нужен, прокрутка плавная глобально. */}
          <a href={`#${CERTIFICATES_GUIDE_ID}`} className={styles.certificateMore}>
            Подробнее
          </a>
        </Text>

        {designs.length > 0 && (
          <div className={styles.certificateGrid}>
            {designs.map((certificate, index) => (
              <Design key={certificate.id} certificate={certificate} isPriority={index < 3} />
            ))}
          </div>
        )}

        {data !== undefined && data.length === 0 && (
          <EmptyState
            title="Сертификатов пока нет"
            description="Загляните позже - или выберите подарок в каталоге"
          />
        )}

        <CertificateGuide {...CERTIFICATES_GUIDE} id={CERTIFICATES_GUIDE_ID} />
      </CatalogTemplate>
    </SiteLayout>
  )
}

export default CertificatesPage
