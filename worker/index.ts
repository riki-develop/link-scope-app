import { launch, type BrowserWorker } from '@cloudflare/playwright'
import { BATCH_SIZE, MAX_LINKS, type Link } from '../src/types'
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
    await page.waitForTimeout(1500)
    const source = publicUrl(page.url())
    const anchors = await page.evaluate((limit) => {
      const links = new Map<string, string>()
      for (const anchor of document.querySelectorAll<HTMLAnchorElement>('a[href]')) {
        if (!['http:', 'https:'].includes(anchor.protocol)) continue
        const href = anchor.href.split('#')[0]
        if (!links.has(href)) links.set(href, (anchor.textContent || '').trim().slice(0, 200))
      }
      return { total: links.size, entries: [...links].slice(0, limit) }
    }, MAX_LINKS)
    const links: Link[] = []
    for (const [href, text] of anchors.entries) {
      try {
        const url = publicUrl(href)
        links.push({ url: url.href, text, type: url.origin === source.origin ? 'internal' : 'external' })
      } catch {
        // Skip non-public destinations.
      }
    }
    return Response.json({ total: anchors.total, links, truncated: anchors.total > MAX_LINKS })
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
