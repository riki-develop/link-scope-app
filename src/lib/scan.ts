import { BATCH_SIZE, type CheckResult, type Extraction, type ScanResponse } from '../types'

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

export async function scan(url: string, signal: AbortSignal, update: (result: ScanResponse) => void) {
  const extract = () => post<Extraction>('/api/scan', { url }, 60000, signal)
  let page: Extraction
  try {
    page = await extract()
  } catch (error) {
    if (!(error instanceof TemporaryFailure)) throw error
    await new Promise(resolve => setTimeout(resolve, 1000))
    signal.throwIfAborted()
    page = await extract()
  }
  let result: ScanResponse = { ...page, total: page.links.length, links: [] }
  update(result)
  for (let i = 0; i < page.links.length; i += BATCH_SIZE) {
    signal.throwIfAborted()
    const batch = page.links.slice(i, i + BATCH_SIZE)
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
    const rows = batch.map((link, index) => ({ ...link, ...checks[index] }))
    result = { ...result, links: [...result.links, ...rows] }
    update(result)
  }
}
