import React, { useState } from 'react'
import useSWR from 'swr'
import type { ICertificateDesign } from 'widgets/types'
import { Alert, Button, Switch } from 'widgets/atoms'
import { EmptyState } from 'widgets/molecules'
import { AdminCertificateDesignsTable } from 'widgets/organisms'
import { useConfirm, useToast } from 'widgets/contexts'
import { IconPlus } from 'widgets/svg'
import { AdminCertificatesTabs } from '@/components/AdminCertificatesTabs'
import { AdminShell } from '@/layouts/AdminShell'
import { flagParam, useQueryParams } from '@/hooks/useQueryParams'
import { messageForError, type ErrorScope } from '@/services/apiErrors'
import {
  archiveCertificateDesign,
  listCertificateDesigns,
  restoreCertificateDesign,
} from '@/services/endpoints/certificates'
import { CERTIFICATES_PATH, productPath, refreshPublicPages } from '@/services/endpoints/revalidate'
import { adminCertificateDesignsKey } from '@/services/swrKeys'
import * as styles from '@/styles/admin.css'

/**
 * Раздел «Сертификаты», вкладка «Дизайны»: список дизайнов с номиналами и
 * наличием, показ архивных и действия «В архив» / «Восстановить».
 *
 * Показ архивных - параметром `deleted` в адресе, как у промокодов. Архив
 * мягкий, и строка не пропадает, а помечается; после любого действия список
 * перечитывается целиком, потому что `deletedAt` и порядок считает бэкенд.
 * Витрину (`/certificates` и страницу дизайна) действия пересобирают.
 */
const AdminCertificatesPage: React.FC = () => {
  const { notify } = useToast()
  const { confirm } = useConfirm()

  const [{ deleted: includeDeleted }, setParams] = useQueryParams({ deleted: flagParam })

  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const {
    data,
    error: fetchError,
    mutate,
  } = useSWR(adminCertificateDesignsKey(includeDeleted), () =>
    listCertificateDesigns(includeDeleted)
  )

  const error =
    fetchError === undefined ? null : messageForError(fetchError, 'admin.certificates.load')
  const isFirstLoad = data === undefined && fetchError === undefined

  const runAction = async (
    design: ICertificateDesign,
    action: () => Promise<unknown>,
    success: string,
    scope: ErrorScope
  ): Promise<void> => {
    setBusyId(design.id)
    setActionError(null)

    try {
      await action()
      notify({ tone: 'success', title: success, description: design.name })
      refreshPublicPages(CERTIFICATES_PATH, productPath(design.slug))
      await mutate()
    } catch (cause: unknown) {
      const message = messageForError(cause, scope)

      setActionError(message)
      notify({ tone: 'danger', title: 'Не получилось', description: message })
    } finally {
      setBusyId(null)
    }
  }

  const handleArchive = async (design: ICertificateDesign): Promise<void> => {
    const confirmed = await confirm({
      title: 'Убрать дизайн в архив?',
      description: `«${design.name}» пропадёт со страницы «Сертификаты», а из заявок, которые ещё не подтверждены, будет убран. В остальных заявках он останется.`,
      confirmLabel: 'В архив',
    })

    if (confirmed) {
      await runAction(
        design,
        () => archiveCertificateDesign(design.id),
        'Дизайн убран в архив',
        'admin.certificate.delete'
      )
    }
  }

  return (
    <AdminShell
      title="Сертификаты"
      summary="Подарочные сертификаты: дизайны с номиналами"
      actions={
        <Button
          isFullWidth="mobile"
          link={{ href: '/admin/certificates/designs/add' }}
          iconStart={<IconPlus />}
        >
          Новый дизайн
        </Button>
      }
    >
      <AdminCertificatesTabs currentHref="/admin/certificates" />

      <div className={styles.filters}>
        <div className={styles.filterSwitches}>
          <Switch
            label="Показывать архивные"
            checked={includeDeleted}
            onChange={next => setParams({ deleted: next })}
          />
        </div>
      </div>

      {(error ?? actionError) !== null && (
        <Alert tone="danger" title="Не получилось">
          {error ?? actionError}
        </Alert>
      )}

      <AdminCertificateDesignsTable
        designs={data ?? []}
        buildEditHref={design => `/admin/certificates/designs/${design.id}`}
        isLoading={isFirstLoad}
        busyId={busyId}
        onArchive={design => {
          void handleArchive(design)
        }}
        onRestore={design => {
          void runAction(
            design,
            () => restoreCertificateDesign(design.id),
            'Дизайн восстановлен',
            'admin.certificate.restore'
          )
        }}
        emptyState={
          <EmptyState
            title="Дизайнов нет"
            description={
              includeDeleted
                ? 'Ни живых, ни архивных дизайнов ещё не заведено'
                : 'Заведите первый дизайн: название, номиналы и фото'
            }
            action={
              <Button isFullWidth="mobile" link={{ href: '/admin/certificates/designs/add' }}>
                Новый дизайн
              </Button>
            }
          />
        }
      />
    </AdminShell>
  )
}

export default AdminCertificatesPage
