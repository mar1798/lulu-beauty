import { act, renderHook } from '@testing-library/react'
import { mutate as globalMutate } from 'swr'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IAdminOrder } from 'widgets/types'
import { ApiError } from '@/services/apiErrors'
import { editAdminOrder } from '@/services/endpoints/admin'
import { useAdminOrderEdit } from './useAdminOrderEdit'

vi.mock('swr', () => ({ mutate: vi.fn() }))
vi.mock('widgets/contexts', () => ({
  useToast: () => ({ notify: vi.fn() }),
  useConfirm: () => ({ confirm: vi.fn(() => Promise.resolve(true)) }),
}))
vi.mock('widgets/molecules', () => ({ primaryImage: () => null }))
vi.mock('widgets/organisms', () => ({ adminOrderNumber: (id: string): string => id }))
vi.mock('widgets/utils', () => ({
  editedItemIds: () => [],
  lostDiscounts: () => [],
  imagesForVariant: () => [],
}))
vi.mock('@/hooks/useProductSearch', () => ({
  useProductSearch: () => ({
    query: '',
    setQuery: vi.fn(),
    products: [],
    isSearching: false,
    error: null,
  }),
}))
vi.mock('@/services/endpoints/admin', () => ({ editAdminOrder: vi.fn() }))

const item = (id: string, quantity: number, faceValue: number | null): object => ({
  id,
  variantId: `variant-${id}`,
  productName: id,
  productSlug: id,
  productImageUrl: null,
  productBrand: null,
  productVolumeMl: null,
  productShade: null,
  productFaceValueCents: faceValue,
  productPriceCents: 1000,
  quantity,
})

const order = {
  id: 'order-1',
  revision: 1,
  paidAt: null,
  canMessage: false,
  items: [item('goods', 1, null), item('cert', 2, 500000)],
} as unknown as IAdminOrder

beforeEach(() => {
  vi.mocked(editAdminOrder).mockReset()
  vi.mocked(globalMutate).mockClear()
})

describe('useAdminOrderEdit', () => {
  it('certificate_line_frozen: перечитывает таблицу и замораживает сертификат в окне', async () => {
    vi.mocked(editAdminOrder).mockRejectedValue(new ApiError(409, 'certificate_line_frozen'))
    const { result } = renderHook(() => useAdminOrderEdit())

    act(() => result.current.open(order))
    act(() => {
      result.current.dialog.onQuantityChange('cert', 5)
      result.current.dialog.onQuantityChange('goods', 3)
    })
    await act(async () => {
      result.current.dialog.onSubmit()
    })

    expect(globalMutate).toHaveBeenCalled()
    expect(result.current.dialog.order?.paidAt).not.toBeNull()

    const cert = result.current.dialog.lines.find(line => line.key === 'cert')
    const goods = result.current.dialog.lines.find(line => line.key === 'goods')

    expect(cert?.quantity).toBe(2)
    expect(cert?.isFrozen).toBe(true)
    expect(goods?.quantity).toBe(3)
  })
})
