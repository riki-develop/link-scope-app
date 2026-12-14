import { launch, type BrowserWorker } from '@cloudflare/playwright'
import { BATCH_SIZE } from '../src/types'
import { collectLinks } from './extract'
import { checkLink, publicUrl } from './links'

async function extract(binding: BrowserWorker, target: URL) {
  const browser = await launch(binding)
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' })
    await page.route('**/*', async route => {
      try {
        publicUrl(route.request().url())
      } catch {
        return route.abort()
      }
      return route.continue()
    })
    const response = await page.goto(target.href, { waitUntil: 'domcontentloaded', timeout: 20000 })
    if (!response?.ok()) {
      return Response.json({ error: `対象ページを取得できませんでした（HTTP ${response?.status() ?? '—'}）。` }, { status: 422 })
    }
    return Response.json(await collectLinks(page))
  } catch (error) {
    console.error('Page extraction failed', error)
    const timedOut = error instanceof Error && error.name === 'TimeoutError'
    const message = timedOut ? '対象ページの読み込みがタイムアウトしました。' : '対象ページを読み込めませんでした。URLや公開状態をご確認ください。'
    return Response.json({ error: message }, { status: 502 })
  } finally {
    await browser.close().catch(() => {})
  }
}

export default {
  async fetch(request: Request, env: { BROWSER: BrowserWorker }) {
    const path = new URL(request.url).pathname
    if (!['/api/scan', '/api/check'].includes(path)) return new Response(null, { status: 404 })
    if (request.method !== 'POST' || request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
      return new Response(null, { status: 400 })
    }
    let urls: URL[]
    try {
      const data = await request.json() as { url?: string, urls?: string[] }
      const input = path === '/api/scan' ? [data.url] : data.urls
      if (!Array.isArray(input) || !input.length || input.length > BATCH_SIZE) throw new Error()
      urls = input.map(value => {
        if (typeof value !== 'string') throw new Error()
        return publicUrl(value)
      })
    } catch {
      return Response.json({ error: '公開ページの HTTP / HTTPS URL を指定してください。' }, { status: 400 })
    }
    try {
      if (path === '/api/scan') return await extract(env.BROWSER, urls[0])
      return Response.json(await Promise.all(urls.map(url => checkLink(url.href))))
    } catch (error) {
      console.error(path, error)
      return Response.json({ error: '検査処理に失敗しました。時間をおいて再度お試しください。' }, { status: 502 })
    }
  },
}
