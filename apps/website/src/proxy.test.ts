// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { NextRequest } from 'next/server'
import { config, proxy } from './proxy'

const run = (path: string): Response => proxy(new NextRequest(`https://sululu.test${path}`))

describe('proxy: старые ссылки на категорию', () => {
  it('`/catalog?category=<slug>` - 308 на страницу категории без query', () => {
    const response = run('/catalog?category=tonery')

    expect(response.status).toBe(308)
    expect(new URL(response.headers.get('Location') ?? '').pathname).toBe(
      '/catalog/category/tonery'
    )
    expect(new URL(response.headers.get('Location') ?? '').search).toBe('')
  })

  it('с другими фильтрами и без категории - пропускает дальше', () => {
    for (const path of ['/catalog', '/catalog?category=tonery&brand=Anua', '/catalog?page=2']) {
      const response = run(path)

      expect(response.headers.get('Location')).toBeNull()
      expect(response.headers.get('x-middleware-next')).toBe('1')
    }
  })

  it('работает только на витрине', () => {
    expect(config.matcher).toBe('/catalog')
  })
})
