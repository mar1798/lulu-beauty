import { useRef, useState } from 'react'
import useSWR, { mutate as globalMutate } from 'swr'
import type {
  IAdminCertificate,
  IAdminCertificateGrantDialogProps,
  IAdminCertificateGrantValues,
  ICustomerOption,
} from 'widgets/types'
import { useToast } from 'widgets/contexts'
import { formatPrice, storeToday } from 'widgets/utils'
import { useCustomerSearch } from '@/hooks/useCustomerSearch'
import { randomUuid } from '@/utils/uuid'
import { isApiError, messageForError } from '@/services/apiErrors'
import { grantCertificate, listCertificateDesigns } from '@/services/endpoints/certificates'
import { adminCertificateDesignsKey, isAdminCertificatesKey } from '@/services/swrKeys'

/**
 * Выдача сертификата в подарок - всё состояние окна «Выдать сертификат»
 * (`AdminCertificateGrantDialog`), кроме полей формы: они живут в самом окне.
 *
 * `requestId` создаётся на открытие окна и живёт до успеха, как у черновика заявки
 * (`useAdminOrderDraft`): повторная отправка (двойной клик, ответ не дошёл и админ
 * нажал ещё раз) вернёт уже выданный код, а не выпустит второй - даже если форму
 * успели поменять. Поэтому тост собирается из ответа сервера, а не из формы: видно,
 * кому и что выдано на самом деле.
 *
 * Пока запрос идёт, окно не закрывается: Escape и крестик зовут `onClose` и тогда.
 */

interface ICertificateGrant {
  /** Пропсы окна целиком - страница только раскладывает их в `AdminCertificateGrantDialog`. */
  dialog: IAdminCertificateGrantDialogProps
  open: () => void
}

export const useCertificateGrant = (): ICertificateGrant => {
  const { notify } = useToast()

  const [isOpen, setIsOpen] = useState(false)
  const [requestId, setRequestId] = useState('')
  const [today, setToday] = useState(() => storeToday().date)
  const [customer, setCustomer] = useState<ICustomerOption | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Состояние обновится только со следующим рендером, а второй клик может прийти раньше.
  const isInFlight = useRef(false)

  const customerSearch = useCustomerSearch(isOpen)
  const designs = useSWR(isOpen ? adminCertificateDesignsKey(false) : null, () =>
    listCertificateDesigns()
  )

  const reset = (): void => {
    setCustomer(null)
    customerSearch.reset()
    setError(null)
  }

  const close = (): void => {
    if (isInFlight.current) {
      return
    }

    setIsOpen(false)
    reset()
  }

  const announce = (certificate: IAdminCertificate): void => {
    const price = formatPrice(certificate.faceValueCents)
    const recipient = certificate.buyer === null ? '' : `${certificate.buyer.name}, `

    notify({
      tone: 'success',
      title: 'Сертификат выдан',
      description: `${certificate.code} - ${recipient}${price}`,
    })
  }

  const submit = async (values: IAdminCertificateGrantValues): Promise<void> => {
    if (isInFlight.current) {
      return
    }

    isInFlight.current = true
    setIsSubmitting(true)
    setError(null)

    try {
      const certificate = await grantCertificate({ requestId, ...values })

      announce(certificate)
      setIsOpen(false)
      reset()
      // Все страницы реестра и сводка в шапке.
      void globalMutate(isAdminCertificatesKey)
    } catch (cause: unknown) {
      setError(messageForError(cause, 'admin.certificate.grant'))

      // Дизайн или номинал убрали, пока окно было открыто, - список надо перечитать.
      if (
        isApiError(cause) &&
        (cause.code === 'product_not_found' ||
          cause.code === 'product_kind_mismatch' ||
          cause.code === 'certificate_face_value_not_found')
      ) {
        void designs.mutate()
      }
    } finally {
      isInFlight.current = false
      setIsSubmitting(false)
    }
  }

  return {
    open: () => {
      setRequestId(randomUuid())
      setToday(storeToday().date)
      setIsOpen(true)
    },
    dialog: {
      isOpen,
      customerSelect: {
        value: customer,
        onChange: next => {
          setCustomer(next)
          setError(null)
        },
        ...customerSearch.props,
      },
      designs: designs.data ?? null,
      designsError:
        designs.error === undefined
          ? null
          : messageForError(designs.error, 'admin.certificates.load'),
      today,
      isBusy: isSubmitting,
      error,
      onSubmit: values => {
        void submit(values)
      },
      onClose: close,
    },
  }
}
