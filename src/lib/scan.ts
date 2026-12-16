import { BATCH_SIZE, PAGE_SIZE, type Scope, type CheckedLink, type CheckResult, type Extraction, type ScanResponse } from '../types'

class TemporaryFailure extends Error {}
class LoginRequired extends Error {}
class BrowserRateLimit extends Error {
  readonly seconds: number
  constructor(message: string, seconds: number) {
    super(message)
    this.seconds = seconds
  }
}

export const MAX_SCAN_RETRIES = 2
export interface RetryStatus { seconds: number, attempt: number }
type NotifyRetry = (status: RetryStatus | null) => void

function wait(seconds: number, signal: AbortSignal, tick: (seconds: number) => void) {
  signal.throwIfAborted()
  return new Promise<void>((resolve, reject) => {
    const deadline = Date.now() + seconds * 1000
    let timer: ReturnType<typeof setTimeout>
    function cancel() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    function step() {
      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        signal.removeEventListener('abort', cancel)
        resolve()
        return
      }
      timer = setTimeout(step, Math.min(remaining, 1000))
      tick(Math.ceil(remaining / 1000))
    }
    signal.addEventListener('abort', cancel, { once: true })
    step()
  })
}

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
      if (response.status === 429 && data?.code === 'BROWSER_RATE_LIMIT') {
        const seconds = Number(response.headers.get('Retry-After'))
        if (Number.isInteger(seconds) && seconds > 0 && seconds <= 60) {
          throw new BrowserRateLimit(message, seconds)
        }
        throw new Error(message + '時間をおいて再度スキャンしてください。')
      }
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

export async function extractPage(
  url: string, scope: Scope, signal: AbortSignal, notify: NotifyRetry = () => {},
): Promise<ScanResponse> {
  let retriedFailure = false
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    try {
      const page = await post<Extraction>('/api/scan', { url, scope }, 60000, signal)
      return { ...page, source: url, scope, checked: [] }
    } catch (error) {
      if (error instanceof BrowserRateLimit) {
        if (attempt >= MAX_SCAN_RETRIES) {
          throw new Error(`${error.message}自動再試行を終了しました。${error.seconds}秒ほど待ってから再度スキャンしてください。`)
        }
        try {
          await wait(error.seconds, signal, seconds => notify({ seconds, attempt: attempt + 1 }))
        } finally {
          notify(null)
        }
      } else if (error instanceof TemporaryFailure && !retriedFailure && attempt < MAX_SCAN_RETRIES) {
        retriedFailure = true
        await wait(1, signal, () => {})
      } else {
        throw error
      }
    }
  }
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
