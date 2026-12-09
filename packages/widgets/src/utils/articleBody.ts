import type { IArticleBlock } from '../types'

/**
 * Текст статьи (`/guides`) - из простого текста владельца в блоки.
 *
 * Владелец пишет статью в обычном поле без панели оформления, поэтому разметка
 * такая, какую можно набрать руками:
 *
 * - пустая строка - граница абзаца; одиночный перенос внутри абзаца - пробел;
 * - строка, начинающаяся с `## `, - подзаголовок (`h2`: `h1` страницы - заголовок статьи);
 * - строка, начинающаяся с `- `, - пункт списка; пункты подряд - один список.
 *
 * Больше ничего: ни ссылок, ни жирного, ни HTML. Разбор возвращает данные, а
 * не разметку, - `ArticleBody` рисует их React-элементами, и любой `<script>`
 * из текста выводится как текст. Модуль чистый: его читают и виджет, и тесты.
 */

const HEADING_PREFIX = /^##(?:\s+|$)/u
const LIST_PREFIX = /^-(?:\s+|$)/u

/** Сколько ссылок нужно статье, чтобы её страница пошла в индекс (правило плана, фаза 7). */
export const ARTICLE_MIN_PRODUCTS = 2
export const ARTICLE_MIN_CATEGORIES = 1

/**
 * Ссылается ли статья на достаточно товаров и категорий: «каждая статья
 * ссылается минимум на 2 товара и 1 категорию» (`SEO_PLAN.md`, фаза 7).
 * Считаются только живые товары - снятые на странице не показываются.
 */
export const hasEnoughArticleLinks = (productCount: number, categoryCount: number): boolean =>
  productCount >= ARTICLE_MIN_PRODUCTS && categoryCount >= ARTICLE_MIN_CATEGORIES

/** Пробелы внутри строки - один; переносы и табуляция - тоже пробел. */
const squash = (value: string): string => value.replace(/\s+/gu, ' ').trim()

export const parseArticleBody = (body: string): IArticleBlock[] => {
  const blocks: IArticleBlock[] = []
  let paragraph: string[] = []
  let list: string[] = []

  const flushParagraph = (): void => {
    const text = squash(paragraph.join(' '))

    if (text !== '') {
      blocks.push({ kind: 'paragraph', text })
    }

    paragraph = []
  }

  const flushList = (): void => {
    if (list.length > 0) {
      blocks.push({ kind: 'list', items: list })
    }

    list = []
  }

  for (const raw of body.replace(/\r\n?/gu, '\n').split('\n')) {
    const line = raw.trim()

    if (line === '') {
      flushParagraph()
      flushList()
      continue
    }

    if (HEADING_PREFIX.test(line)) {
      flushParagraph()
      flushList()

      const text = squash(line.replace(HEADING_PREFIX, ''))

      if (text !== '') {
        blocks.push({ kind: 'heading', text })
      }

      continue
    }

    if (LIST_PREFIX.test(line)) {
      flushParagraph()

      const item = squash(line.replace(LIST_PREFIX, ''))

      if (item !== '') {
        list.push(item)
      }

      continue
    }

    // Обычная строка сразу после списка начинает абзац, а не продолжает пункт.
    flushList()
    paragraph.push(line)
  }

  flushParagraph()
  flushList()

  return blocks
}
