import { BATCH_SIZE, PAGE_SIZE, type Scope, type CheckedLink, type CheckResult, type Extraction, type ScanResponse } from '../types'

class TemporaryFailure extends Error {}
class LoginRequired extends Error {}

async function post<T>(path: string, body: object, timeout: number, signal: AbortSignal): Promise<T> {
  const timer = AbortSignal.timeout(timeout)
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.any([signal, timer]),
    })
    if (response.type === 'opaqueredirect' || response.status === 401) {
      throw new LoginRequired('認証が必要です。ページを再読み込みしてログインしてください。')
    }
    const data = await response.json().catch(() => null)
    if (!response.ok || !data) {
      const message = data?.error || `検査サーバーから正しい応答を取得できませんでした（HTTP ${response.status}）。`
      if (response.status >= 500) throw new TemporaryFailure(message)
      throw new Error(message)
    }
    return data
  } catch (error) {
    signal.throwIfAborted()
    if (timer.aborted) throw new Error('検査サーバーの応答がタイムアウトしました。')
    if (error instanceof TypeError) {
      throw new TemporaryFailure('検査サーバーと通信できませんでした。接続を確認し、ページを再読み込みしてください。')
    }
    throw error
  }
}

export function needsReview(link: CheckedLink) {
  return link.state !== 'alive' && link.state !== 'redirect'
}

export async function extractPage(url: string, scope: Scope, signal: AbortSignal): Promise<ScanResponse> {
  const extract = () => post<Extraction>('/api/scan', { url, scope }, 60000, signal)
  let page: Extraction
  try {
    page = await extract()
  } catch (error) {
    if (!(error instanceof TemporaryFailure)) throw error
    await new Promise(resolve => setTimeout(resolve, 1000))
    signal.throwIfAborted()
    page = await extract()
  }
  return { ...page, source: url, scope, checked: [] }
}

export type Action = 'next' | 'all' | 'retry'
export interface Progress { done: number, total: number }

export async function checkLinks(
  result: ScanResponse, action: Action, signal: AbortSignal,
  update: (result: ScanResponse, progress: Progress) => void,
) {
  // Normal runs always extend the checked prefix. A retry replaces rows in place.
  const start = result.checked.length
  const pending = action === 'retry'
    ? result.checked.filter(needsReview)
    : result.links.slice(start, action === 'next' ? start + PAGE_SIZE : undefined)
  const checked = new Map(result.checked.map(link => [link.url, link]))
  update(result, { done: 0, total: pending.length })
  for (let i = 0; i < pending.length; i += BATCH_SIZE) {
    signal.throwIfAborted()
    const batch = pending.slice(i, i + BATCH_SIZE)
    const urls = batch.map(link => link.url)
    let checks: CheckResult[]
    try {
      checks = await post<CheckResult[]>('/api/check', { urls }, 15000, signal)
      if (batch.some((link, index) => checks[index]?.url !== link.url)) throw new Error('検査結果が一致しません。')
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof LoginRequired) throw error
      checks = urls.map(url => ({
        url, state: 'error', error: error instanceof Error ? error.message : '検査結果を取得できませんでした。',
        initialStatus: null, finalStatus: null, responseTimeMs: null, redirectTo: null,
      }))
    }
    signal.throwIfAborted()
    batch.forEach((link, index) => checked.set(link.url, { ...link, ...checks[index] }))
    update({ ...result, checked: [...checked.values()] }, { done: i + batch.length, total: pending.length })
  }
}
