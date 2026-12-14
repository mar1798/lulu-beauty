import React, { useState } from 'react'
import { useRouter } from 'next/router'
import useSWR, { mutate as globalMutate } from 'swr'
import type {
  IAdminCertificateDesignValues,
  IProductImage,
  IProductImageArrangement,
  IProductImageUpload,
} from 'widgets/types'
import { Alert, Button, Skeleton, formatPrice } from 'widgets/atoms'
import { EmptyState } from 'widgets/molecules'
import { AdminCertificateDesignForm } from 'widgets/organisms'
import { useConfirm, useToast } from 'widgets/contexts'
import { CertificateTemplateSection } from '@/components/CertificateTemplateSection'
import { AdminShell } from '@/layouts/AdminShell'
import { isApiError, messageForError } from '@/services/apiErrors'
import {
  arrangeProductImages,
  deleteProductImage,
  uploadProductImage,
} from '@/services/endpoints/admin'
import {
  archiveCertificateDesign,
  getCertificateDesign,
  restoreCertificateDesign,
  updateCertificateDesign,
} from '@/services/endpoints/certificates'
import { CERTIFICATES_PATH, productPath, refreshPublicPages } from '@/services/endpoints/revalidate'
import { adminCertificateDesignKey, isAdminCertificateDesignsKey } from '@/services/swrKeys'

/**
 * Карточка дизайна сертификата: поля, номиналы и галерея.
 *
 * Устроена как карточка товара: после загрузки, удаления и перестановки фото
 * дизайн перечитывается целиком (главное фото и порядок решает бэкенд), а форма
 * при этом не пересоздаётся, чтобы не выбросить несохранённые правки.
 *
 * Архивный дизайн открывается только на просмотр (`includeDeleted`): плашка «В архиве»,
 * поля отключены, фото без управления, вместо «В архив» - «Восстановить». Правки
 * номиналов, которые убирают их из заявок, перед сохранением просят подтверждения.
 */

const NOT_FOUND = 404

const AdminCertificateDesignPage: React.FC = () => {
  const router = useRouter()
  const { notify } = useToast()
  const { confirm } = useConfirm()

  const designId = typeof router.query.id === 'string' ? router.query.id : null

  // Ключ формы: после сохранения она показывает ответ бэкенда (нормализованный slug), а не набранное.
  const [saveVersion, setSaveVersion] = useState(0)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isRestoring, setIsRestoring] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [isImageBusy, setIsImageBusy] = useState(false)
  const [imageError, setImageError] = useState<string | null>(null)

  const {
    data: design,
    isLoading,
    error: fetchError,
    mutate,
  } = useSWR(designId === null ? null : adminCertificateDesignKey(designId), () =>
    getCertificateDesign(designId as string, true)
  )

  const error =
    fetchError === undefined ? null : messageForError(fetchError, 'admin.certificates.load')
  const status = isApiError(fetchError) ? fetchError.status : null

  const handleSubmit = async (values: IAdminCertificateDesignValues): Promise<void> => {
    if (designId === null) {
      return
    }

    // Убранный номинал пропадает из неподтверждённых заявок, а покупателям уходит сообщение.
    const removed =
      design?.faceValues.filter(saved => !values.faceValues.some(value => value.id === saved.id)) ??
      []

    if (removed.length > 0) {
      const confirmed = await confirm({
        title: 'Убрать номиналы?',
        description: `Номиналы ${removed.map(value => formatPrice(value.faceValueCents)).join(', ')} пропадут из заявок, которые ещё не подтверждены, - покупатели получат сообщение в боте.`,
        confirmLabel: 'Сохранить',
      })

      if (!confirmed) {
        return
      }
    }

    setIsSubmitting(true)
    setFormError(null)

    // Slug редактируемый: если его поменяли, устарела и прежняя страница.
    const previousSlug = design?.slug

    try {
      const saved = await updateCertificateDesign(designId, {
        name: values.name,
        slug: values.slug,
        descriptionHtml: values.descriptionHtml === '' ? null : values.descriptionHtml,
        searchName: values.searchName === '' ? null : values.searchName,
        altNames: values.altNames,
        faceValues: values.faceValues,
      })

      notify({ tone: 'success', title: 'Дизайн сохранён' })
      refreshPublicPages(
        CERTIFICATES_PATH,
        productPath(saved.slug),
        previousSlug === undefined || previousSlug === saved.slug ? null : productPath(previousSlug)
      )
      await mutate()
      void globalMutate(isAdminCertificateDesignsKey)
      setSaveVersion(current => current + 1)
    } catch (cause: unknown) {
      setFormError(messageForError(cause, 'admin.certificate.update'))
    } finally {
      setIsSubmitting(false)
    }
  }

  const runImageAction = async (action: () => Promise<unknown>, success: string): Promise<void> => {
    setIsImageBusy(true)
    setImageError(null)

    try {
      await action()
      notify({ tone: 'success', title: success })
      // Адрес фото в статике запечён: страницу сертификатов и дизайна надо пересобрать.
      refreshPublicPages(CERTIFICATES_PATH, design === undefined ? null : productPath(design.slug))
      await mutate()
      void globalMutate(isAdminCertificateDesignsKey)
    } catch (cause: unknown) {
      setImageError(messageForError(cause, 'admin.certificate.images'))
      // Из пачки часть могла загрузиться до отказа - галерея должна их показать.
      void mutate()
    } finally {
      setIsImageBusy(false)
    }
  }

  // По одному и по порядку: параллельные загрузки легли бы в порядке ответов, а не выбора.
  const handleImagesUpload = (uploads: IProductImageUpload[]): void => {
    if (designId === null) {
      return
    }

    void runImageAction(
      async () => {
        for (const upload of uploads) {
          await uploadProductImage(designId, {
            file: upload.file,
            alt: upload.alt === '' ? undefined : upload.alt,
            hidden: upload.hidden,
          })
        }
      },
      uploads.length === 1 ? 'Фотография загружена' : `Загружено фотографий: ${uploads.length}`
    )
  }

  const handleImagesArrange = (arrangement: IProductImageArrangement[]): void => {
    if (designId === null) {
      return
    }

    void runImageAction(() => arrangeProductImages(designId, arrangement), 'Галерея сохранена')
  }

  const handleImageDelete = async (image: IProductImage): Promise<void> => {
    if (designId === null) {
      return
    }

    const confirmed = await confirm({
      title: 'Удалить фотографию?',
      description: 'Файл пропадёт со страницы сертификата сразу',
      confirmLabel: 'Удалить',
    })

    if (confirmed) {
      await runImageAction(() => deleteProductImage(designId, image.id), 'Фотография удалена')
    }
  }

  const handleArchive = async (): Promise<void> => {
    if (design === undefined) {
      return
    }

    const confirmed = await confirm({
      title: 'Убрать дизайн в архив?',
      description: `«${design.name}» пропадёт со страницы «Сертификаты», а из заявок, которые ещё не подтверждены, будет убран. В остальных заявках он останется.`,
      confirmLabel: 'В архив',
    })

    if (!confirmed) {
      return
    }

    try {
      await archiveCertificateDesign(design.id)
      notify({ tone: 'success', title: 'Дизайн убран в архив' })
      refreshPublicPages(CERTIFICATES_PATH, productPath(design.slug))
      void globalMutate(isAdminCertificateDesignsKey)
      await router.push('/admin/certificates')
    } catch (cause: unknown) {
      setFormError(messageForError(cause, 'admin.certificate.delete'))
    }
  }

  const handleRestore = async (): Promise<void> => {
    if (design === undefined) {
      return
    }

    setIsRestoring(true)
    setFormError(null)

    try {
      await restoreCertificateDesign(design.id)
      notify({ tone: 'success', title: 'Дизайн восстановлен', description: design.name })
      refreshPublicPages(CERTIFICATES_PATH, productPath(design.slug))
      await mutate()
      void globalMutate(isAdminCertificateDesignsKey)
    } catch (cause: unknown) {
      const message = messageForError(cause, 'admin.certificate.restore')

      setFormError(message)
      notify({ tone: 'danger', title: 'Не получилось', description: message })
    } finally {
      setIsRestoring(false)
    }
  }

  const content = (): React.ReactNode => {
    if (status === NOT_FOUND) {
      return (
        <EmptyState
          title="Дизайн не найден"
          description="Возможно, ссылка устарела"
          action={
            <Button isFullWidth="mobile" link={{ href: '/admin/certificates' }}>
              К списку дизайнов
            </Button>
          }
        />
      )
    }

    if (error !== null) {
      return (
        <Alert tone="danger" title="Не получилось">
          {error}
        </Alert>
      )
    }

    if (isLoading || design === undefined) {
      return <Skeleton height={420} shape="block" />
    }

    const isArchived = design.deletedAt !== null

    return (
      <>
        {isArchived && (
          <Alert tone="warning" title="В архиве">
            Дизайн убран с витрины и из неподтверждённых заявок. Чтобы править его, восстановите.
          </Alert>
        )}
        <AdminCertificateDesignForm
          key={saveVersion}
          isReadOnly={isArchived}
          design={design}
          isSubmitting={isSubmitting}
          error={formError}
          images={design.images}
          isImageBusy={isImageBusy}
          imageError={imageError}
          onSubmit={values => {
            void handleSubmit(values)
          }}
          onImagesUpload={handleImagesUpload}
          onImageDelete={image => {
            void handleImageDelete(image)
          }}
          onImagesArrange={handleImagesArrange}
          footer={
            isArchived ? (
              <Button
                isFullWidth="mobile"
                isLoading={isRestoring}
                onClick={() => {
                  void handleRestore()
                }}
              >
                Восстановить
              </Button>
            ) : (
              <Button
                isFullWidth="mobile"
                variant="danger"
                onClick={() => {
                  void handleArchive()
                }}
              >
                В архив
              </Button>
            )
          }
        />
        <CertificateTemplateSection designId={design.id} isReadOnly={isArchived} />
      </>
    )
  }

  return (
    <AdminShell
      title={design?.name ?? 'Дизайн сертификата'}
      summary={design === undefined ? undefined : `/catalog/${design.slug}`}
      actions={
        <Button isFullWidth="mobile" variant="secondary" link={{ href: '/admin/certificates' }}>
          К списку
        </Button>
      }
    >
      {content()}
    </AdminShell>
  )
}

export default AdminCertificateDesignPage
