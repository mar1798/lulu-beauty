import React, { useState } from 'react'
import useSWR, { useSWRConfig } from 'swr'
import type { IAdminBrand, IAdminBrandValues } from 'widgets/types'
import { AdminBrandsPanel } from 'widgets/organisms'
import { useConfirm, useToast } from 'widgets/contexts'
import { AdminShell } from '@/layouts/AdminShell'
import { messageForError } from '@/services/apiErrors'
import { listBrandDirectory, mergeBrand, updateBrand } from '@/services/endpoints/admin'
import { SHOWCASE_PATHS, refreshPublicPages } from '@/services/endpoints/revalidate'
import { brandDirectoryKey, isAdminBrandsKey } from '@/services/swrKeys'

/**
 * Справочник брендов (SEO_PLAN.md, 8.2).
 *
 * Бренды не создаются здесь: бренд заводится сам, когда его впервые называют в
 * карточке товара или в импорте. Здесь правят то, что код угадывать не должен:
 * русские написания («Б Лаб»), адрес будущей страницы бренда и опечатки —
 * слиянием двух брендов в один.
 *
 * Слияние спрашивает подтверждение: обратно бренды не разделить, товары
 * переходят к выбранному бренду все сразу.
 */
const AdminBrandsPage: React.FC = () => {
  const { notify } = useToast()
  const { confirm } = useConfirm()
  const { mutate: globalMutate } = useSWRConfig()

  const [isBusy, setIsBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const {
    data,
    isLoading,
    error: fetchError,
    mutate,
  } = useSWR<IAdminBrand[]>(brandDirectoryKey, () => listBrandDirectory())

  const error = fetchError === undefined ? null : messageForError(fetchError, 'admin.brands')

  const run = async (action: () => Promise<unknown>, success: string): Promise<boolean> => {
    setIsBusy(true)
    setActionError(null)

    try {
      await action()
      notify({ tone: 'success', title: success })
      // Имя бренда стоит на главной (лента брендов) и в фильтре каталога.
      // Карточки товаров догонят по `revalidate`, как после правки категории.
      refreshPublicPages(...SHOWCASE_PATHS)
      // Подсказки «Производитель» в форме товара и фильтр списка товаров.
      void globalMutate(isAdminBrandsKey)
      await mutate()

      return true
    } catch (cause: unknown) {
      const message = messageForError(cause, 'admin.brands')

      setActionError(message)
      notify({ tone: 'danger', title: 'Не получилось', description: message })

      return false
    } finally {
      setIsBusy(false)
    }
  }

  const handleMerge = async (source: IAdminBrand, target: IAdminBrand): Promise<boolean> => {
    const confirmed = await confirm({
      title: `Слить «${source.name}» в «${target.name}»?`,
      description: `Все товары «${source.name}» перейдут к «${target.name}», а «${source.name}» останется его прежним написанием - импорт и старые ссылки будут находить «${target.name}». Разделить бренды обратно нельзя.`,
      confirmLabel: 'Слить',
    })

    if (!confirmed) {
      return false
    }

    return run(() => mergeBrand(source.id, target.id), 'Бренды слиты')
  }

  return (
    <AdminShell
      title="Бренды"
      summary="Русские написания видны покупателю под названием товара; слияние исправляет опечатки в названии бренда"
    >
      <AdminBrandsPanel
        brands={data ?? []}
        isLoading={isLoading}
        isBusy={isBusy}
        error={error ?? actionError}
        onUpdate={(brand: IAdminBrand, values: IAdminBrandValues) =>
          run(() => updateBrand(brand.id, values), 'Бренд сохранён')
        }
        onMerge={handleMerge}
      />
    </AdminShell>
  )
}

export default AdminBrandsPage
