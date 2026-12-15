import React from 'react'
import { Alert } from 'widgets/atoms'
import { useActiveCycle } from '@/hooks/useActiveCycle'

/**
 * Строка «сбор закрыт, но сертификат можно оформить» - вместо `ClosedCycleNotice` на
 * страницах сертификатов: подарочный сертификат покупается и без открытого сбора
 * (заявка вне сбора), поэтому «Приём заказов закрыт» здесь было бы неправдой.
 *
 * Пока состояние сбора неизвестно, не рисуется ничего - как и `ClosedCycleNotice`.
 */
export const CertificateClosedNote: React.FC = () => {
  const { isClosed } = useActiveCycle()

  if (!isClosed) {
    return null
  }

  return <Alert tone="info">Сбор сейчас закрыт, но сертификат можно оформить в любое время</Alert>
}
