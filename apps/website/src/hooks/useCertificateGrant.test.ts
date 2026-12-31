import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  IAdminCertificate,
  IAdminCertificateGrantValues,
  ICustomerOption,
} from 'widgets/types'
import { ApiError } from '@/services/apiErrors'
import { grantCertificate } from '@/services/endpoints/certificates'
import { useCertificateGrant } from './useCertificateGrant'

const notify = vi.fn()

/* Баррели `widgets/*` тянут стили vanilla-extract - подмена та же, что в соседних тестах. */
vi.mock('widgets/contexts', () => ({ useToast: () => ({ notify }) }))
vi.mock('widgets/utils', () => ({
  formatPrice: (cents: number): string => String(cents),
  storeToday: (): { date: string } => ({ date: '2026-12-30' }),
}))
vi.mock('widgets/hooks', () => ({ useDebouncedValue: (value: string): string => value }))
vi.mock('@/services/endpoints/certificates', () => ({
  grantCertificate: vi.fn(),
  listCertificateDesigns: vi.fn(() => Promise.resolve([])),
}))
vi.mock('@/services/endpoints/admin', () => ({ listAdminUsers: vi.fn() }))

const mocked = vi.mocked(grantCertificate)

const values: IAdminCertificateGrantValues = {
  userId: 'user',
  designId: 'design',
  variantId: 'variant',
  validUntil: '2027-03-30',
  note: null,
  message: null,
}

const issued = {
  code: 'GIFT-AB12-CD34',
  faceValueCents: 300000,
  buyer: { id: 'user', name: 'Айгерим', phone: '' },
} as IAdminCertificate

const openDialog = (): { current: ReturnType<typeof useCertificateGrant> } => {
  const { result } = renderHook(() => useCertificateGrant())

  act(() => result.current.open())
  act(() => result.current.dialog.customerSelect.onChange({ id: 'user' } as ICustomerOption))

  return result
}

const submit = async (result: { current: ReturnType<typeof useCertificateGrant> }): Promise<void> =>
  act(async () => result.current.dialog.onSubmit(values))

const sentIds = (): string[] => mocked.mock.calls.map(([payload]) => payload.requestId)

beforeEach(() => {
  mocked.mockReset()
  notify.mockReset()
})

describe('useCertificateGrant', () => {
  it('после успеха закрывает окно, забывает клиента и называет код в тосте', async () => {
    mocked.mockResolvedValue(issued)
    const result = openDialog()

    await submit(result)

    expect(mocked).toHaveBeenCalledWith({ ...values, requestId: expect.any(String) })
    expect(result.current.dialog.isOpen).toBe(false)
    expect(result.current.dialog.customerSelect.value).toBeNull()
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ description: expect.stringContaining('GIFT-AB12-CD34') })
    )
  })

  it('отказ остаётся в окне, повтор идёт с тем же requestId, новая выдача - с новым', async () => {
    mocked.mockRejectedValueOnce(new ApiError(404, 'certificate_face_value_not_found'))
    mocked.mockResolvedValue(issued)
    const result = openDialog()

    await submit(result)

    expect(result.current.dialog.isOpen).toBe(true)
    expect(result.current.dialog.error).toMatch(/номинала/)
    expect(result.current.dialog.customerSelect.value).not.toBeNull()

    await submit(result)
    act(() => result.current.open())
    await submit(result)

    const [first, second, third] = sentIds()

    expect(second).toBe(first)
    expect(third).not.toBe(first)
  })

  it('пока запрос идёт, окно не закрывается и второй раз не отправляется', async () => {
    let resolve: (certificate: IAdminCertificate) => void = () => {}

    mocked.mockReturnValue(
      new Promise(done => {
        resolve = done
      })
    )
    const result = openDialog()

    // Два клика в одном тике, до перерисовки с `isBusy`.
    act(() => {
      result.current.dialog.onSubmit(values)
      result.current.dialog.onSubmit(values)
    })
    act(() => result.current.dialog.onClose())

    expect(mocked).toHaveBeenCalledTimes(1)
    expect(result.current.dialog.isOpen).toBe(true)
    expect(result.current.dialog.customerSelect.value).not.toBeNull()

    await act(async () => resolve(issued))

    expect(result.current.dialog.isOpen).toBe(false)
  })
})
