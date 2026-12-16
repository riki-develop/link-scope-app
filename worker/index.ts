import { createHash, timingSafeEqual } from 'node:crypto'
import { launch, type BrowserWorker } from '@cloudflare/playwright'
import { BATCH_SIZE, type Scope } from '../src/types'
import { browserLimitResponse } from './browserLimit'
import { collectLinks } from './extract'
import { checkLink, publicUrl } from './links'

async function extract(binding: BrowserWorker, target: URL, scope: Scope) {
  let browser
  try {
    browser = await launch(binding)
  } catch (error) {
    const limited = browserLimitResponse(error)
    if (limited) return limited
    throw error
  }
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
    return Response.json(await collectLinks(page, scope))
  } catch (error) {
    console.error('Page extraction failed', error)
    const timedOut = error instanceof Error && error.name === 'TimeoutError'
    const message = timedOut ? '対象ページの読み込みがタイムアウトしました。' : '対象ページを読み込めませんでした。URLや公開状態をご確認ください。'
    return Response.json({ error: message }, { status: 502 })
  } finally {
    await browser.close().catch(() => {})
  }
}

interface WorkerEnv extends Env {
  BASIC_AUTH_USER: string
  BASIC_AUTH_PASSWORD: string
}

function digest(value: string) {
  return createHash('sha256').update(value).digest()
}

function authenticate(request: Request, env: WorkerEnv) {
  if (!env.BASIC_AUTH_USER || !env.BASIC_AUTH_PASSWORD) {
    return new Response('Service unavailable', { status: 503 })
  }
  const token = request.headers.get('Authorization')?.match(/^Basic +([a-z0-9+/]+=*)$/i)?.[1]
  const expected = Buffer.from(`${env.BASIC_AUTH_USER}:${env.BASIC_AUTH_PASSWORD}`).toString('base64')
  if (!token || !timingSafeEqual(digest(token), digest(expected))) {
    return new Response('Authentication required', {
      status: 401,
      headers: { 'WWW-Authenticate': 'Basic realm="LinkScope", charset="UTF-8"' },
    })
  }
}

async function serve(request: Request, env: WorkerEnv): Promise<Response> {
  const path = new URL(request.url).pathname
  if (!path.startsWith('/api/')) {
    const assetsRequest = new Request(request)
    assetsRequest.headers.delete('Authorization')
    return env.ASSETS.fetch(assetsRequest)
  }
  if (!['/api/scan', '/api/check'].includes(path)) return new Response(null, { status: 404 })
  if (request.method !== 'POST' || request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    return new Response(null, { status: 400 })
  }
  let urls: URL[]
  let scope: Scope = 'all'
  try {
    const data = await request.json() as { url?: string, urls?: string[], scope?: unknown }
    if (path === '/api/scan' && data.scope !== undefined) {
      if (data.scope !== 'all' && data.scope !== 'internal' && data.scope !== 'external') {
        return Response.json({ error: '検査対象が正しくありません。' }, { status: 400 })
      }
      scope = data.scope
    }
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
    if (path === '/api/scan') return await extract(env.BROWSER, urls[0], scope)
    return Response.json(await Promise.all(urls.map(url => checkLink(url.href))))
  } catch (error) {
    console.error(path, error)
    return Response.json({ error: '検査処理に失敗しました。時間をおいて再度お試しください。' }, { status: 502 })
  }
}

export default {
  async fetch(request: Request, env: WorkerEnv) {
    const denied = import.meta.env.DEV ? undefined : authenticate(request, env)
    const response = denied ?? await serve(request, env)
    const headers = new Headers(response.headers)
    headers.set('X-Robots-Tag', 'noindex, nofollow')
    headers.set('Cache-Control', 'private, no-store')
    return new Response(response.body, { status: response.status, headers })
  },
}
