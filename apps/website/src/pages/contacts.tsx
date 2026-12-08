import React from 'react'
import type { IInfoFact, IInfoSection } from 'widgets/types'
import { AppLink, Button, Text } from 'widgets/atoms'
import { InfoPage } from '@/components/InfoPage'
import { CONTACTS_PAGE } from '@/utils/infoPages'
import {
  INSTAGRAM_HANDLE,
  INSTAGRAM_URL,
  telegramBotHandle,
  telegramBotUrl,
} from '@/utils/contacts'

/**
 * «Контакты».
 *
 * Ровно два канала из таблицы «Факты владельца (08.12.2026)» в `SEO_PLAN.md`:
 * Instagram и Telegram-бот. Телефона и адреса нет — их нет и у магазина для
 * публикации, поэтому нет и разметки `LocalBusiness`/`PostalAddress`: она
 * требует адреса, а выдуманный адрес хуже отсутствующего.
 *
 * Имя бота — из переменной окружения (`telegramBotHandle`), как везде на сайте:
 * в разработке это тестовый бот. Без неё (локальная сборка) строка о боте
 * остаётся, но без ссылки и кнопки — ссылка в никуда хуже её отсутствия.
 */

const ContactsPage: React.FC = () => {
  const botUrl = telegramBotUrl()
  const botHandle = telegramBotHandle()

  const facts: IInfoFact[] = [
    { label: 'Instagram', value: INSTAGRAM_HANDLE },
    { label: 'Telegram', value: botHandle ?? 'бот магазина' },
    { label: 'Заявки', value: 'на сайте, пока открыт сбор' },
  ]

  const sections: IInfoSection[] = [
    {
      id: 'telegram',
      title: 'Telegram-бот',
      body: [
        <Text key="bot" tone="secondary">
          Бот{' '}
          {botUrl === null || botHandle === null ? (
            'магазина'
          ) : (
            <AppLink href={botUrl} target="_blank">
              {botHandle}
            </AppLink>
          )}{' '}
          - основной канал связи: через него вы входите на сайт, получаете подтверждение заявки и
          счёт, отправляете чек.
        </Text>,
        'Написать магазину можно кнопкой «✍️ Написать Sululu» в меню бота - ответ придёт туда же. Писать боту можно после первого входа на сайт.',
        ...(botUrl === null
          ? []
          : [
              <div key="open">
                <Button link={{ href: botUrl, target: '_blank' }} isFullWidth="mobile">
                  Открыть бота
                </Button>
              </div>,
            ]),
      ],
    },
    {
      id: 'instagram',
      title: 'Instagram',
      body: [
        <Text key="instagram" tone="secondary">
          Instagram магазина -{' '}
          <AppLink href={INSTAGRAM_URL} target="_blank">
            {INSTAGRAM_HANDLE}
          </AppLink>
          . Написать можно и туда, в личные сообщения.
        </Text>,
      ],
    },
    {
      id: 'orders',
      title: 'Как заказать',
      body: [
        <Text key="orders" tone="secondary">
          Заявки принимаются на сайте: соберите корзину в{' '}
          <AppLink href="/catalog">каталоге</AppLink> и оформите заявку, пока открыт сбор.
          Подтверждение, счёт и реквизиты пришлёт бот. Условия доставки и оплаты - на странице{' '}
          <AppLink href="/delivery">«Доставка и оплата»</AppLink>.
        </Text>,
      ],
    },
  ]

  return (
    <InfoPage
      page={CONTACTS_PAGE}
      lead="Магазин на связи в Telegram-боте и в Instagram. Заявки оформляются на сайте, а подтверждение, счёт и ответы на вопросы приходят в боте."
      facts={facts}
      sections={sections}
    />
  )
}

export default ContactsPage
