import React, { useCallback, useState } from 'react'
import Head from 'next/head'
import useSWR from 'swr'
import type { IMyCertificate, IPromoCode } from 'widgets/types'
import { Alert, Button, Heading, Skeleton } from 'widgets/atoms'
import { CertificateCodeCard, EmptyState, PromoCodeCard } from 'widgets/molecules'
import { AccountTemplate } from 'widgets/templates'
import { useToast } from 'widgets/contexts'
import { SiteLayout } from '@/layouts/SiteLayout'
import { ACCOUNT_NAVIGATION } from '@/layouts/accountNavigation'
import { useAuth } from '@/contexts/AuthContext'
import { useLoginHref } from '@/hooks/useLoginHref'
import { messageForError } from '@/services/apiErrors'
import { downloadMyCertificatePdf, listMyCertificates } from '@/services/endpoints/certificates'
import { saveBlob } from '@/services/api'
import { listMyPromoCodes } from '@/services/endpoints/promotions'
import { myCertificatesKey, promoCodesKey } from '@/services/swrKeys'
import * as styles from '@/styles/layout.css'

/**
 * Промокоды покупателя: выданные за акции, с копированием и статусом.
 *
 * Приватная и клиентская, как «Мои заявки»: гостя не уводим, а предлагаем войти.
 * Статус каждого кода считает сервер (`EXPIRED` - по сроку на момент ответа), здесь
 * он только показан. Порядок: сначала те, что можно применить, затем остальные -
 * внутри групп остаётся серверный (новые выше).
 *
 * Под кодами - раздел «Подарочные сертификаты» с сертификатами покупателя, купленными и
 * подаренными (код, остаток, срок, история списаний). Он появляется, только если сертификаты
 * есть: у остальных страница не меняется. Сбой загрузки любого из разделов показывается
 * в нём самом и другой не трогает.
 */

const SKELETON_CARDS = 2
const USABLE: ReadonlySet<IPromoCode['status']> = new Set(['ACTIVE', 'RESERVED'])

/** Применимые коды вперёд; сортировка устойчива, порядок внутри группы сохраняется. */
const usableFirst = (codes: readonly IPromoCode[]): IPromoCode[] => [
  ...codes.filter(code => USABLE.has(code.status)),
  ...codes.filter(code => !USABLE.has(code.status)),
]

const PromoCodesPage: React.FC = () => {
  const { user, isLoading: isAuthLoading } = useAuth()
  const loginHref = useLoginHref()
  const { notify } = useToast()
  const userId = user?.id ?? null

  const {
    data,
    isLoading,
    error: fetchError,
    mutate,
  } = useSWR(userId === null ? null : promoCodesKey(userId), listMyPromoCodes)

  const {
    data: certificates,
    error: certificatesFetchError,
    mutate: mutateCertificates,
  } = useSWR(userId === null ? null : myCertificatesKey(userId), listMyCertificates)

  const error = fetchError === undefined ? null : messageForError(fetchError, 'promoCodes.load')
  const certificatesError =
    certificatesFetchError === undefined
      ? null
      : messageForError(certificatesFetchError, 'certificates.load')
  const hasCertificates = certificates !== undefined && certificates.length > 0
  const showCertificates = hasCertificates || certificatesError !== null

  const [pdfBusyId, setPdfBusyId] = useState<string | null>(null)

  // Файл собирается на сервере на лету и приходит блобом: ошибку (404, сеть) видно в тосте,
  // а не пустым файлом, как случилось бы с голой ссылкой.
  const downloadPdf = useCallback(
    (certificate: IMyCertificate): void => {
      setPdfBusyId(certificate.id)
      void (async (): Promise<void> => {
        try {
          saveBlob(
            await downloadMyCertificatePdf(certificate.id),
            `certificate-${certificate.code}.pdf`
          )
        } catch (cause: unknown) {
          notify({
            tone: 'danger',
            title: 'Не получилось',
            description: messageForError(cause, 'certificates.pdf'),
          })
        } finally {
          setPdfBusyId(null)
        }
      })()
    },
    [notify]
  )

  const copy = useCallback(
    (code: string): void => {
      void (async (): Promise<void> => {
        try {
          await navigator.clipboard.writeText(code)
          notify({ tone: 'success', title: 'Код скопирован', subject: code })
        } catch {
          // Без доступа к буферу (http, Telegram Web): код в карточке выделяется целиком по нажатию.
          notify({
            tone: 'warning',
            title: 'Не удалось скопировать',
            description: 'Нажмите на код, чтобы выделить его, и скопируйте вручную',
          })
        }
      })()
    },
    [notify]
  )

  const content = (): React.ReactNode => {
    if (user === null && !isAuthLoading) {
      return (
        <EmptyState
          title="Промокоды видны после входа"
          description="Войдите - и здесь появятся промокоды, которые вы получили за участие в акциях"
          action={
            <Button link={{ href: loginHref }} isFullWidth="mobile">
              Войти
            </Button>
          }
        />
      )
    }

    const skeleton = (
      <div className={styles.promoCodeGrid} aria-busy={true}>
        {Array.from({ length: SKELETON_CARDS }, (_, index) => (
          <Skeleton key={index} shape="block" width="100%" height={240} />
        ))}
      </div>
    )

    if (error === null && (isAuthLoading || isLoading || data === undefined)) {
      return skeleton
    }

    const promoCodes = data ?? []

    if (error === null && promoCodes.length === 0) {
      // Пустой список промокодов - не повод показывать «пока нет», пока не ясно про сертификаты.
      if (certificates === undefined && certificatesError === null) {
        return skeleton
      }

      if (!showCertificates) {
        return (
          <EmptyState
            title="Промокодов пока нет"
            description="Их выдают за участие в акциях: после оплаты заявки код появится здесь и придёт в Telegram"
            action={
              <Button link={{ href: '/catalog' }} isFullWidth="mobile">
                В каталог
              </Button>
            }
          />
        )
      }
    }

    return (
      <>
        {(error !== null || promoCodes.length > 0) && (
          <section className={styles.accountSection}>
            {showCertificates && <Heading level={2}>Промокоды</Heading>}

            {error !== null ? (
              <Alert
                tone="danger"
                title="Не получилось"
                action={
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      void mutate()
                    }}
                  >
                    Повторить
                  </Button>
                }
              >
                {error}
              </Alert>
            ) : (
              <div className={styles.promoCodeGrid}>
                {usableFirst(promoCodes).map(code => (
                  <PromoCodeCard
                    key={code.id}
                    code={code}
                    onCopy={copy}
                    buildOrderHref={orderId => `/orders/${orderId}`}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        {showCertificates && (
          <section className={styles.accountSection}>
            <Heading level={2}>Подарочные сертификаты</Heading>

            {certificatesError !== null ? (
              <Alert
                tone="danger"
                title="Не получилось"
                action={
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      void mutateCertificates()
                    }}
                  >
                    Повторить
                  </Button>
                }
              >
                {certificatesError}
              </Alert>
            ) : (
              <div className={styles.promoCodeGrid}>
                {(certificates ?? []).map(certificate => (
                  <CertificateCodeCard
                    key={certificate.id}
                    certificate={certificate}
                    onCopy={copy}
                    onDownloadPdf={downloadPdf}
                    isPdfBusy={pdfBusyId === certificate.id}
                    // Карточка сама даёт ссылку у списаний только со своей заявкой (`isOwnOrder`)
                    // и у «Куплен в заявке» (`sourceOrderId`).
                    buildOrderHref={orderId => `/orders/${orderId}`}
                  />
                ))}
              </div>
            )}
          </section>
        )}
      </>
    )
  }

  return (
    <SiteLayout>
      <Head>
        <title>Промокоды - Sululu</title>
        <meta name="robots" content="noindex" />
      </Head>

      <AccountTemplate
        title="Промокоды"
        summary="Код вводится при оформлении заявки: на одну заявку - один промокод и один сертификат"
        navigation={ACCOUNT_NAVIGATION}
        currentHref="/promocodes"
      >
        {content()}
      </AccountTemplate>
    </SiteLayout>
  )
}

export default PromoCodesPage
