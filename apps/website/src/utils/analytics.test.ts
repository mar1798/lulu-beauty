import { describe, expect, it } from 'vitest'
import {
  GTAG_CONFIG,
  gtagScriptUrl,
  isAdminPath,
  normalizeMeasurementId,
  pageLocation,
  pagePath,
  shouldLoadAnalytics,
} from '@/utils/analytics'

describe('normalizeMeasurementId', () => {
  it('пустое или незаданное значение выключает аналитику', () => {
    expect(normalizeMeasurementId(undefined)).toBeNull()
    expect(normalizeMeasurementId('')).toBeNull()
    expect(normalizeMeasurementId('   ')).toBeNull()
  })

  it('принимает идентификатор потока GA4, обрезая пробелы', () => {
    expect(normalizeMeasurementId(' G-AB12CD34EF ')).toBe('G-AB12CD34EF')
    expect(normalizeMeasurementId('g-ab12cd34ef')).toBe('G-AB12CD34EF')
  })

  it('не принимает чужие форматы и мусор', () => {
    expect(normalizeMeasurementId('UA-12345-1')).toBeNull()
    expect(normalizeMeasurementId('GTM-ABC123')).toBeNull()
    expect(normalizeMeasurementId('G-ABC"><script>')).toBeNull()
  })
})

describe('isAdminPath', () => {
  it('ловит раздел владельца в любом виде', () => {
    expect(isAdminPath('/admin')).toBe(true)
    expect(isAdminPath('/admin/')).toBe(true)
    expect(isAdminPath('/admin/products/[id]')).toBe(true)
    expect(isAdminPath('/admin/orders?status=PENDING')).toBe(true)
    expect(isAdminPath('/admin#top')).toBe(true)
  })

  it('не задевает публичные страницы с похожим началом', () => {
    expect(isAdminPath('/')).toBe(false)
    expect(isAdminPath('/catalog?q=admin')).toBe(false)
    expect(isAdminPath('/administration')).toBe(false)
    expect(isAdminPath('/guides/admin')).toBe(false)
  })
})

describe('shouldLoadAnalytics', () => {
  it('без идентификатора не грузится нигде', () => {
    expect(shouldLoadAnalytics(null, '/')).toBe(false)
    expect(shouldLoadAnalytics(null, '/catalog')).toBe(false)
  })

  it('с идентификатором - на публичных страницах, но не в админке', () => {
    expect(shouldLoadAnalytics('G-AB12CD34EF', '/')).toBe(true)
    expect(shouldLoadAnalytics('G-AB12CD34EF', '/catalog/[slug]')).toBe(true)
    expect(shouldLoadAnalytics('G-AB12CD34EF', '/admin')).toBe(false)
    expect(shouldLoadAnalytics('G-AB12CD34EF', '/admin/orders/[id]')).toBe(false)
  })
})

describe('адреса просмотров', () => {
  it('путь для сравнения - без query и фрагмента', () => {
    expect(pagePath('/catalog?brand=x&page=2')).toBe('/catalog')
    expect(pagePath('/catalog/serum#reviews')).toBe('/catalog/serum')
    expect(pagePath('?x=1')).toBe('/')
  })

  it('page_location сохраняет utm, но не фрагмент с данными Telegram', () => {
    expect(pageLocation('https://sululu.store', '/?utm_source=chatgpt.com')).toBe(
      'https://sululu.store/?utm_source=chatgpt.com'
    )
    expect(pageLocation('https://sululu.store', '/catalog#tgWebAppData=user%3D123')).toBe(
      'https://sululu.store/catalog'
    )
  })

  it('скрипт - с googletagmanager.com, под который открыт CSP', () => {
    expect(gtagScriptUrl('G-AB12CD34EF')).toBe(
      'https://www.googletagmanager.com/gtag/js?id=G-AB12CD34EF'
    )
  })
})

describe('GTAG_CONFIG', () => {
  it('просмотры шлёт только компонент, рекламные функции выключены', () => {
    expect(GTAG_CONFIG).toEqual({
      send_page_view: false,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    })
  })
})
