import { createElement } from 'react'
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Analytics } from './Analytics'

/*
  Подсчёт просмотров в `Analytics`: то, что легко сломать незаметно, - двойной
  просмотр на смене query, просмотры из админки и заголовок страницы, который
  `next/head` меняет уже после `routeChangeComplete`.
*/

// `vi.hoisted`: фабрика `vi.mock` поднимается над импортами, а `Analytics` читает
// идентификатор при загрузке модуля.
const { ID } = vi.hoisted(() => ({ ID: 'G-TEST1234' }))

type Handler = (url: string) => void

const handlers = new Set<Handler>()
const router = {
  pathname: '/',
  events: {
    on: (_event: string, handler: Handler): void => {
      handlers.add(handler)
    },
    off: (_event: string, handler: Handler): void => {
      handlers.delete(handler)
    },
  },
}

vi.mock('next/router', () => ({ useRouter: (): typeof router => router }))
vi.mock('next/script', () => ({ default: (): null => null }))
vi.mock('@/сonfig', () => ({
  publicConfig: (key: string): string => (key === 'gaMeasurementId' ? ID : ''),
}))

interface IWindow {
  dataLayer?: unknown[]
  gtag?: unknown
  [key: string]: unknown
}

const win = (): IWindow => window as unknown as IWindow

/** Просмотры из очереди `dataLayer` - параметры каждого `gtag('event', 'page_view', ...)`. */
const pageViews = (): Record<string, unknown>[] =>
  (win().dataLayer ?? [])
    .map(entry => Array.from(entry as ArrayLike<unknown>))
    .filter(args => args[0] === 'event' && args[1] === 'page_view')
    .map(args => args[2] as Record<string, unknown>)

/** Переход клиентским роутером: адрес и заголовок меняются, затем событие. */
const navigate = (url: string, title: string): void => {
  window.history.pushState({}, '', url)
  handlers.forEach(handler => handler(url))
  // `next/head` обновляет заголовок уже после события.
  document.title = title
  vi.runAllTimers()
}

describe('Analytics', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    delete win().dataLayer
    delete win().gtag
    delete win()[`ga-disable-${ID}`]
    window.history.replaceState({}, '', '/catalog?utm_source=chatgpt.com')
    document.title = 'Каталог'
  })

  afterEach(() => {
    cleanup()
    handlers.clear()
    vi.useRealTimers()
  })

  it('sends one page_view on mount with location and title, without a referrer', () => {
    render(createElement(Analytics))

    expect(pageViews()).toEqual([
      {
        page_location: `${window.location.origin}/catalog?utm_source=chatgpt.com`,
        page_title: 'Каталог',
      },
    ])
  })

  it('does not count a query-only change as a new page view', () => {
    render(createElement(Analytics))
    navigate('/catalog?brand=x', 'Каталог')

    expect(pageViews()).toHaveLength(1)
  })

  it('takes the title of the new page and chains the referrer', () => {
    render(createElement(Analytics))
    navigate('/products/serum', 'Сыворотка')

    expect(pageViews()[1]).toEqual({
      page_location: `${window.location.origin}/products/serum`,
      page_title: 'Сыворотка',
      page_referrer: `${window.location.origin}/catalog?utm_source=chatgpt.com`,
    })
  })

  it('sends nothing from /admin and disables the tag there', () => {
    render(createElement(Analytics))
    navigate('/admin/orders', 'Заявки')

    expect(pageViews()).toHaveLength(1)
    expect(win()[`ga-disable-${ID}`]).toBe(true)
  })

  it('counts the same public page again after a visit to /admin', () => {
    render(createElement(Analytics))
    navigate('/admin', 'Админка')
    navigate('/catalog', 'Каталог')

    expect(pageViews()).toHaveLength(2)
    expect(win()[`ga-disable-${ID}`]).toBe(false)
  })

  it('sends nothing on an /admin first load', () => {
    window.history.replaceState({}, '', '/admin/products')
    render(createElement(Analytics))

    expect(pageViews()).toHaveLength(0)
    expect(win()[`ga-disable-${ID}`]).toBe(true)
  })
})
