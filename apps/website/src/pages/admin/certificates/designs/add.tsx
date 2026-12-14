import React, { useState } from 'react'
import { mutate as globalMutate } from 'swr'
import type { IAdminCertificateDesignValues } from 'widgets/types'
import { Button } from 'widgets/atoms'
import { AdminCertificateDesignForm } from 'widgets/organisms'
import { useToast } from 'widgets/contexts'
import { AdminShell } from '@/layouts/AdminShell'
import { messageForError } from '@/services/apiErrors'
import { uploadProductImage } from '@/services/endpoints/admin'
import { createCertificateDesign } from '@/services/endpoints/certificates'
import { CERTIFICATES_PATH, productPath, refreshPublicPages } from '@/services/endpoints/revalidate'
import { isAdminCertificateDesignsKey } from '@/services/swrKeys'

/**
 * Создание дизайна сертификата.
 *
 * Как «Новый товар»: без редиректа, после успеха форма сбрасывается через `key`.
 * Фото, выбранные в форме, грузятся следующими запросами после создания (id
 * дизайна есть только в его ответе) - по одному и по порядку, чтобы первое стало
 * главным; на первой неудаче остальные не грузятся.
 */
const AdminCertificateDesignCreatePage: React.FC = () => {
  const { notify } = useToast()
  const [formVersion, setFormVersion] = useState(0)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (values: IAdminCertificateDesignValues): Promise<void> => {
    setIsSubmitting(true)
    setError(null)

    try {
      const design = await createCertificateDesign({
        name: values.name,
        slug: values.slug,
        descriptionHtml: values.descriptionHtml === '' ? null : values.descriptionHtml,
        searchName: values.searchName === '' ? null : values.searchName,
        altNames: values.altNames,
        faceValues: values.faceValues,
      })

      for (const [index, image] of values.images.entries()) {
        try {
          await uploadProductImage(design.id, {
            file: image.file,
            alt: image.alt === '' ? undefined : image.alt,
            hidden: image.hidden,
          })
        } catch (cause: unknown) {
          // Дизайн уже создан, фото - нет: причина называется здесь, а не на карточке.
          notify({
            tone: 'info',
            title:
              index === 0
                ? 'Дизайн создан, но фото не загрузились'
                : `Дизайн создан, загружено фото: ${index} из ${values.images.length}`,
            description: `${messageForError(cause, 'admin.certificate.images').replace(/\.$/, '')}. Остальные фото можно добавить на карточке дизайна.`,
          })
          break
        }
      }

      notify({ tone: 'success', title: 'Дизайн создан', description: values.name })
      // После загрузки фото: пересобирать страницы дважды незачем.
      refreshPublicPages(CERTIFICATES_PATH, productPath(design.slug))
      void globalMutate(isAdminCertificateDesignsKey)
      setFormVersion(current => current + 1)
    } catch (cause: unknown) {
      setError(messageForError(cause, 'admin.certificate.create'))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <AdminShell
      title="Новый дизайн"
      summary="После сохранения форма очищается - можно сразу добавить следующий дизайн"
      actions={
        <Button isFullWidth="mobile" variant="secondary" link={{ href: '/admin/certificates' }}>
          К списку
        </Button>
      }
    >
      <AdminCertificateDesignForm
        key={formVersion}
        isSubmitting={isSubmitting}
        error={error}
        onSubmit={values => {
          void handleSubmit(values)
        }}
      />
    </AdminShell>
  )
}

export default AdminCertificateDesignCreatePage
