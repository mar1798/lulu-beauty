import React, { useState } from 'react'
import useSWR, { mutate as globalMutate } from 'swr'
import { Skeleton } from 'widgets/atoms'
import { AdminCertificateTemplateEditor } from 'widgets/organisms'
import type { ICertificateBoxes } from 'widgets/types'
import { useConfirm, useToast } from 'widgets/contexts'
import { saveBlob } from '@/services/api'
import { isApiError, messageForError } from '@/services/apiErrors'
import {
  deleteCertificateTemplate,
  downloadCertificatePreview,
  getCertificateTemplate,
  saveCertificateTemplateBoxes,
  uploadCertificateTemplate,
} from '@/services/endpoints/certificates'
import { adminCertificateTemplateKey, isAdminCertificateDesignsKey } from '@/services/swrKeys'

export interface ICertificateTemplateSectionProps {
  designId: string
  /** Архивный дизайн: шаблон только на просмотр. */
  isReadOnly: boolean
}

/**
 * Шаблон PDF на карточке дизайна: загрузка картинки, рамки, «Пример PDF».
 *
 * Шаблона может не быть - бэкенд отвечает 404 `template_not_found`, это обычное состояние,
 * а не ошибка загрузки. Редактор пересоздаётся (`key`) при смене картинки, чтобы взять
 * рамки с сервера; «Пример PDF» скачивается запросом с токеном, ошибка видна в редакторе.
 */
export const CertificateTemplateSection: React.FC<ICertificateTemplateSectionProps> = ({
  designId,
  isReadOnly,
}) => {
  const { notify } = useToast()
  const { confirm } = useConfirm()
  const [isBusy, setIsBusy] = useState(false)
  const [isPreviewing, setIsPreviewing] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const {
    data: template,
    error: fetchError,
    isLoading,
    mutate,
  } = useSWR(adminCertificateTemplateKey(designId), () => getCertificateTemplate(designId), {
    // Код template_not_found - шаблона нет: повторять нечего.
    shouldRetryOnError: false,
  })

  const hasNoTemplate = isApiError(fetchError) && fetchError.code === 'template_not_found'
  const loadError =
    fetchError === undefined || hasNoTemplate
      ? null
      : messageForError(fetchError, 'admin.certificate.template')

  const run = async (action: () => Promise<unknown>, success: string): Promise<void> => {
    setIsBusy(true)
    setActionError(null)

    try {
      await action()
      notify({ tone: 'success', title: success })
      // `mutate()` без данных перечитывает ключ; после удаления он снова даст 404 - «шаблона нет».
      await mutate()
      void globalMutate(isAdminCertificateDesignsKey)
    } catch (cause: unknown) {
      setActionError(messageForError(cause, 'admin.certificate.template'))
    } finally {
      setIsBusy(false)
    }
  }

  const handleUpload = (file: File): void => {
    void run(() => uploadCertificateTemplate(designId, file), 'Картинка шаблона загружена')
  }

  const handleSaveBoxes = (boxes: ICertificateBoxes): void => {
    void run(() => saveCertificateTemplateBoxes(designId, boxes), 'Рамки сохранены')
  }

  const handleDelete = async (): Promise<void> => {
    const confirmed = await confirm({
      title: 'Убрать шаблон PDF?',
      description:
        'Покупатели перестанут получать PDF: останется только код сообщением. Уже отправленные файлы не меняются.',
      confirmLabel: 'Убрать',
    })

    if (confirmed) {
      await run(() => deleteCertificateTemplate(designId), 'Шаблон убран')
    }
  }

  const handlePreview = (): void => {
    setIsPreviewing(true)
    setActionError(null)
    void (async (): Promise<void> => {
      try {
        saveBlob(await downloadCertificatePreview(designId), 'certificate-preview.pdf')
      } catch (cause: unknown) {
        setActionError(messageForError(cause, 'admin.certificate.template'))
      } finally {
        setIsPreviewing(false)
      }
    })()
  }

  if (isLoading) {
    return <Skeleton height={320} shape="block" />
  }

  return (
    <AdminCertificateTemplateEditor
      // Новая картинка - новый редактор: рамки берутся из ответа сервера.
      key={template?.imageUrl ?? 'none'}
      template={hasNoTemplate ? null : (template ?? null)}
      isReadOnly={isReadOnly}
      isBusy={isBusy}
      isPreviewing={isPreviewing}
      error={actionError ?? loadError}
      onUploadImage={handleUpload}
      onSaveBoxes={handleSaveBoxes}
      onPreview={handlePreview}
      onDelete={() => {
        void handleDelete()
      }}
    />
  )
}
